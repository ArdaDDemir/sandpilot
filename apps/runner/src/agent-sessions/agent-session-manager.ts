import Docker from "dockerode";
import { randomUUID } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  agentNames,
  agentSessionNotRunningMessage,
  type AgentCredential,
  type AgentProvider,
  type AgentSessionNotice,
  type AgentSessionServerMessage,
  type CodexLogin,
  type DiagnosticCheck,
  type RpcResult,
  type RunnerAgentSessionStartRequest,
  type RunnerAgentSessionStartResponse,
  type RunnerAgentSessionStopResponse,
  type RunnerCodexSessionStartRequest,
  type RunnerCodexWorkspaceDiagnosticsResponse
} from "@sandpilot/shared";
import { createSecretPathResolver } from "../secrets/secret-paths.js";
import type { ModelAccess, OpenModelAccess } from "../workspace-network/workspace-network.js";
import { createExecResizer } from "../terminal/exec-resizer.js";
import { agentLaunchFor, codexLaunchFor } from "./agent-commands.js";
import { createAttentionDetector } from "./attention-detector.js";

const writableCodexHomeRoot = "/home/agent/.sandpilot/codex-home";
const pidFilePattern =
  /^(?:\/home\/agent\/\.sandpilot\/codex-home\/[A-Za-z0-9_-]+|\/tmp)\/sandpilot-[0-9a-f-]{36}\.pid$/;
const safeSessionSegmentPattern = /^[A-Za-z0-9_-]+$/;
const maxBufferedSessionMessages = 200;
const escapeCharacter = String.fromCharCode(27);
const bellCharacter = String.fromCharCode(7);
// Matches credential values, not words such as "secret" that appear in ordinary code.
const credentialPatterns = [
  /("(?:access_token|refresh_token|id_token|token|OPENAI_API_KEY)"\s*:\s*")[^"]+/gi,
  /(\bbearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi,
  /(\b)eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+/g,
  /(\b)(?:sk-[\w-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|AIza[\w-]{30,})/g
];

const stripOscCodes = (value: string) => {
  let output = "";

  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === escapeCharacter && value[index + 1] === "]") {
      index += 2;

      while (index < value.length) {
        if (value[index] === bellCharacter) {
          break;
        }

        if (value[index] === escapeCharacter && value[index + 1] === "\\") {
          index += 1;
          break;
        }

        index += 1;
      }

      continue;
    }

    output += value[index];
  }

  return output;
};

export const sanitizeAgentOutput = (data: string, apiKey?: string) => {
  const output = credentialPatterns.reduce(
    (current, pattern) => current.replace(pattern, "$1[redacted]"),
    stripOscCodes(data)
  );

  // Claude Code shows the last 20 characters when it asks whether to use a key.
  return apiKey
    ? output.replaceAll(apiKey, "[redacted]").replaceAll(apiKey.slice(-20), "[redacted]")
    : output;
};

export type AgentSessionProcess = {
  close(): void;
  resize(cols: number, rows: number): void;
  write(data: string): void;
};

export type DockerAgentSessionClient = {
  commandExists(containerId: string, command: string): Promise<boolean>;
  isContainerRunning(containerId: string): Promise<boolean>;
  openAgent(input: {
    /** Set for Codex only. */
    codexHome?: string;
    command: string[];
    containerId: string;
    env?: string[];
    onClose: () => void;
    onData: (data: string) => void;
    user: string;
    workingDir: string;
  }): Promise<AgentSessionProcess>;
  prepareCodexHome?(input: {
    containerId: string;
    /** The content of auth.json, or null for a session with an API key. */
    login: string | null;
    writableCodexHome: string;
  }): Promise<void>;
};

type AgentSessionManagerOptions = {
  attention?: { minimumWorkMs: number; quietMs: number };
  dockerClient: DockerAgentSessionClient;
  openModelAccess?: OpenModelAccess;
  secretsRoot?: string;
};

type LaunchInput = {
  agentSessionId: string;
  apiKey?: string;
  open: (
    handlers: Pick<
      Parameters<DockerAgentSessionClient["openAgent"]>[0],
      "onClose" | "onData" | "user" | "workingDir"
    >
  ) => Promise<AgentSessionProcess>;
  provider: AgentProvider;
  /** Called once, when the session has ended or did not start. */
  release?: () => void;
  workspaceId: string;
};

type ActiveSession = {
  attention: ReturnType<typeof createAttentionDetector>;
  outputBuffer: AgentSessionServerMessage[];
  process: AgentSessionProcess;
  subscribers: Set<(message: AgentSessionServerMessage) => void>;
  workspaceId: string;
};

export class AgentSessionManager {
  private readonly attention: AgentSessionManagerOptions["attention"];
  private readonly noticeListeners = new Set<(notice: AgentSessionNotice) => void>();
  private readonly dockerClient: DockerAgentSessionClient;
  private readonly openModelAccess: AgentSessionManagerOptions["openModelAccess"];
  private readonly secretPaths: ReturnType<typeof createSecretPathResolver>;
  // Starts at the current time so that it keeps increasing after a restart.
  private lastSeq = Date.now() * 1000;
  private readonly sessions = new Map<string, ActiveSession>();
  private readonly sessionByWorkspace = new Map<string, string>();
  // Opening a process takes a while, and a second request must not start another one.
  private readonly startingWorkspaces = new Set<string>();

  constructor({
    attention,
    dockerClient,
    openModelAccess,
    secretsRoot = ".sandpilot/secrets"
  }: AgentSessionManagerOptions) {
    this.attention = attention;
    this.dockerClient = dockerClient;
    this.openModelAccess = openModelAccess;
    this.secretPaths = createSecretPathResolver({ secretsRoot });
  }

  has(agentSessionId: string) {
    return this.sessions.has(agentSessionId);
  }

  /** Reports what happens in every session, whether or not a browser shows it. */
  onNotice(listener: (notice: AgentSessionNotice) => void) {
    this.noticeListeners.add(listener);

    return () => {
      this.noticeListeners.delete(listener);
    };
  }

  private notify(agentSessionId: string, type: AgentSessionNotice["type"]) {
    for (const listener of this.noticeListeners) {
      listener({ agentSessionId, type });
    }
  }

  /** Starts Codex with the login of an account, or with an API key that stays here. */
  async startCodex({
    accountId,
    agentSessionId,
    containerId,
    credential,
    resumeProviderSessionId = null,
    userId,
    workspaceId
  }: RunnerCodexSessionStartRequest): Promise<RpcResult<RunnerAgentSessionStartResponse>> {
    return this.reserve(workspaceId, async () => {
      if (
        !safeSessionSegmentPattern.test(agentSessionId) ||
        (credential && credential.modelProvider !== "openai")
      ) {
        return startFailed("CODEX");
      }

      if (!(await this.safeBoolean(() => this.dockerClient.isContainerRunning(containerId)))) {
        return notRunningError;
      }

      if (
        !(await this.safeBoolean(() =>
          this.dockerClient.commandExists(containerId, "codex")
        ))
      ) {
        return {
          error: {
            code: "CODEX_CLI_NOT_FOUND",
            message: "Codex CLI is not installed in the workspace container."
          }
        };
      }

      const login = credential ? null : await this.readCodexLogin({ accountId, userId });

      if (!credential && !login) {
        return {
          error: {
            code: "CODEX_CREDENTIALS_NOT_FOUND",
            message: "The login of this Codex account was not found. Sign in again under Accounts."
          }
        };
      }

      const codexHome = `${writableCodexHomeRoot}/${agentSessionId}`;

      return this.launchWithAccess("CODEX", containerId, credential, (access) => {
        const { command, env } = codexLaunchFor(
          resumeProviderSessionId,
          access?.baseUrl ?? null
        );

        return {
          agentSessionId,
          open: async (handlers) => {
            await this.dockerClient.prepareCodexHome?.({
              containerId,
              login,
              writableCodexHome: codexHome
            });

            return this.dockerClient.openAgent({
              ...handlers,
              codexHome,
              command,
              containerId,
              env
            });
          },
          workspaceId
        };
      });
    });
  }

  /** Starts or continues an agent. Its API key stays in the runner. */
  async start({
    agentSessionId,
    containerId,
    credential,
    loginProfile = null,
    provider,
    providerSessionId,
    workspaceId
  }: RunnerAgentSessionStartRequest): Promise<RpcResult<RunnerAgentSessionStartResponse>> {
    return this.reserve(workspaceId, async () => {
      const agentLaunch = agentLaunchFor(
        provider,
        providerSessionId,
        credential?.modelProvider ?? null,
        loginProfile
      );

      if (!agentLaunch) {
        return startFailed(provider);
      }

      if (!(await this.safeBoolean(() => this.dockerClient.isContainerRunning(containerId)))) {
        return notRunningError;
      }

      if (
        !(await this.safeBoolean(() =>
          this.dockerClient.commandExists(containerId, agentLaunch.binary)
        ))
      ) {
        return {
          error: {
            code: "AGENT_CLI_NOT_FOUND",
            message: `${agentNames[provider]} is not installed in this workspace. Run pnpm workspace:image:build:agents on the server, then create a new workspace.`
          }
        };
      }

      return this.launchWithAccess(provider, containerId, credential, (access) => ({
        agentSessionId,
        open: (handlers) =>
          this.dockerClient.openAgent({
            ...handlers,
            command: agentLaunch.command,
            containerId,
            env: agentLaunch.env(access?.baseUrl ?? null)
          }),
        workspaceId
      }));
    });
  }

  /** Opens access to the model first, and ends it with the session. */
  private async launchWithAccess(
    provider: AgentProvider,
    containerId: string,
    credential: AgentCredential | null,
    describe: (
      access: ModelAccess | null
    ) => Pick<LaunchInput, "agentSessionId" | "open" | "workspaceId">
  ): Promise<RpcResult<RunnerAgentSessionStartResponse>> {
    let access: ModelAccess | null = null;

    if (credential) {
      try {
        if (!this.openModelAccess) {
          throw new Error("Access to models is not configured.");
        }

        access = await this.openModelAccess(containerId, credential);
      } catch (error) {
        const failure = startFailed(provider);

        return {
          error: {
            ...failure.error,
            message: `${failure.error.message} ${error instanceof Error ? error.message : ""}`.trim()
          }
        };
      }
    }

    return this.launch({
      ...describe(access),
      apiKey: credential?.apiKey,
      provider,
      release: access?.release
    });
  }

  private async reserve(
    workspaceId: string,
    start: () => Promise<RpcResult<RunnerAgentSessionStartResponse>>
  ): Promise<RpcResult<RunnerAgentSessionStartResponse>> {
    if (
      this.sessionByWorkspace.has(workspaceId) ||
      this.startingWorkspaces.has(workspaceId)
    ) {
      return {
        error: {
          code: "AGENT_SESSION_ALREADY_RUNNING",
          message: "An agent session is already running for this workspace"
        }
      };
    }

    this.startingWorkspaces.add(workspaceId);

    try {
      return await start();
    } finally {
      this.startingWorkspaces.delete(workspaceId);
    }
  }

  private async launch({
    agentSessionId,
    apiKey,
    open,
    provider,
    release,
    workspaceId
  }: LaunchInput): Promise<RpcResult<RunnerAgentSessionStartResponse>> {
    const subscribers = new Set<(message: AgentSessionServerMessage) => void>();
    const outputBuffer: AgentSessionServerMessage[] = [];
    const attention = createAttentionDetector({
      ...this.attention,
      onAttention: () => this.notify(agentSessionId, "attention")
    });
    const publish = (original: AgentSessionServerMessage) => {
      let message = original;

      if (message.type === "output") {
        message = { ...message, seq: ++this.lastSeq };
        outputBuffer.push(message);

        if (outputBuffer.length > maxBufferedSessionMessages) {
          outputBuffer.shift();
        }
      }

      for (const subscriber of subscribers) {
        subscriber(message);
      }
    };
    let process: AgentSessionProcess;

    try {
      process = await open({
        onClose: () => {
          attention.stop();
          release?.();
          publish({
            type: "disconnected",
            message: `${agentNames[provider]} session closed`
          });

          // A stopped process can close after the same session was resumed.
          if (this.sessions.get(agentSessionId)?.subscribers === subscribers) {
            this.sessions.delete(agentSessionId);
            this.sessionByWorkspace.delete(workspaceId);
            this.notify(agentSessionId, "ended");
          }
        },
        onData: (data) => {
          const sanitizedData = sanitizeAgentOutput(data, apiKey);

          if (!sanitizedData) {
            return;
          }

          attention.output();
          publish({
            type: "output",
            data: sanitizedData
          });
        },
        user: "agent",
        workingDir: "/workspace"
      });
    } catch {
      release?.();
      return startFailed(provider);
    }

    this.sessions.set(agentSessionId, {
      attention,
      outputBuffer,
      process,
      subscribers,
      workspaceId
    });
    this.sessionByWorkspace.set(workspaceId, agentSessionId);

    publish({
      type: "connected"
    });

    return {
      processId: agentSessionId,
      status: "RUNNING"
    };
  }

  stop(agentSessionId: string): RunnerAgentSessionStopResponse {
    const session = this.sessions.get(agentSessionId);

    if (session) {
      session.attention.stop();
      // Removed first, because a session that ends by itself is reported.
      this.sessions.delete(agentSessionId);
      this.sessionByWorkspace.delete(session.workspaceId);
      session.process.close();
    }

    return {
      status: "STOPPED"
    };
  }

  status(agentSessionId: string): RunnerAgentSessionStopResponse | {
    status: "RUNNING";
  } {
    return {
      status: this.sessions.has(agentSessionId) ? "RUNNING" : "STOPPED"
    };
  }

  subscribe(
    agentSessionId: string,
    subscriber: (message: AgentSessionServerMessage) => void
  ) {
    const session = this.sessions.get(agentSessionId);

    if (!session) {
      subscriber({
        type: "error",
        message: agentSessionNotRunningMessage
      });
      return () => undefined;
    }

    session.subscribers.add(subscriber);
    subscriber({
      type: "connected"
    });
    for (const message of session.outputBuffer) {
      subscriber(message);
    }

    return () => {
      session.subscribers.delete(subscriber);
    };
  }

  write(agentSessionId: string, data: string) {
    const session = this.sessions.get(agentSessionId);

    session?.attention.input(data);
    session?.process.write(data);
  }

  resize(agentSessionId: string, cols: number, rows: number) {
    this.sessions.get(agentSessionId)?.process.resize(cols, rows);
  }

  async diagnostics({
    containerId
  }: {
    containerId: string;
  }): Promise<RunnerCodexWorkspaceDiagnosticsResponse> {
    const checks: DiagnosticCheck[] = [];

    const containerRunning = await this.safeBoolean(() =>
      this.dockerClient.isContainerRunning(containerId)
    );
    checks.push(
      containerRunning
        ? ok("workspace-running", "Workspace container", "Workspace container is running.")
        : error(
            "workspace-running",
            "Workspace container",
            "Workspace container is not running.",
            "Start the workspace before starting Codex."
          )
    );

    const workspaceCodexCli = containerRunning
      ? await this.safeBoolean(() => this.dockerClient.commandExists(containerId, "codex"))
      : false;
    checks.push(
      workspaceCodexCli
        ? ok(
            "workspace-codex-cli",
            "Workspace Codex CLI",
            "Codex CLI is available inside the workspace container."
          )
        : error(
            "workspace-codex-cli",
            "Workspace Codex CLI",
            "Codex CLI is not installed in the workspace container.",
            "Rebuild the workspace image with pnpm workspace:image:build and recreate the workspace."
          )
    );

    return { checks };
  }

  private async safeBoolean(check: () => Promise<boolean>) {
    try {
      return await check();
    } catch {
      return false;
    }
  }

  private async readCodexLogin({ accountId, userId }: CodexLogin) {
    try {
      const login = await readFile(
        path.join(this.secretPaths.codexDir(userId, accountId), "auth.json"),
        "utf8"
      );

      return login.trim() || null;
    } catch {
      return null;
    }
  }
}

const notRunningError = {
  error: {
    code: "WORKSPACE_NOT_RUNNING" as const,
    message: "Workspace container is not running."
  }
};

const startFailed = (provider: AgentProvider) => ({
  error: {
    code: "AGENT_SESSION_START_FAILED" as const,
    message: `Failed to start ${agentNames[provider]} session.`
  }
});

const ok = (id: string, label: string, message: string): DiagnosticCheck => ({
  id,
  label,
  message,
  status: "OK"
});

const error = (
  id: string,
  label: string,
  message: string,
  fix?: string
): DiagnosticCheck => ({
  fix,
  id,
  label,
  message,
  status: "ERROR"
});

/** Runs as root, because the parent directory belongs to root in older workspaces. */
const codexHomeDirectoryScript = [
  "set -eu",
  'mkdir -p "$SANDPILOT_CODEX_HOME"',
  // Without -h, a link in the place of the directory would be followed.
  'chown -h agent:agent "$SANDPILOT_CODEX_HOME"'
].join("\n");

/** Runs as the agent user, which can also change everything in the directory. */
export const createCodexHomePreparationScript = () =>
  [
    "set -eu",
    "umask 077",
    'cd "$SANDPILOT_CODEX_HOME"',
    'if [ -z "$SANDPILOT_CODEX_LOGIN" ]; then',
    "  rm -f auth.json .sandpilot-login",
    "else",
    // Codex refreshes its login here. Only a login of another account replaces it.
    '  login="$(printf %s "$SANDPILOT_CODEX_LOGIN" | sha256sum | cut -d " " -f 1)"',
    '  if [ ! -f auth.json ] || [ "$(cat .sandpilot-login 2>/dev/null || true)" != "$login" ]; then',
    '    printf %s "$SANDPILOT_CODEX_LOGIN" > auth.json',
    '    printf %s "$login" > .sandpilot-login',
    "  fi",
    "fi",
    "touch config.toml",
    'if ! grep -Eq \'^\\[projects\\."/workspace"\\]\' config.toml; then',
    '  printf \'\\n[projects."/workspace"]\\ntrust_level = "trusted"\\n\' >> config.toml',
    "fi"
  ].join("\n");

export const createDockerAgentSessionClient = (
  docker = new Docker()
): DockerAgentSessionClient => {
  const isSafeWritableCodexHome = (value: string) =>
    value.startsWith(`${writableCodexHomeRoot}/`);

  const waitForExecStream = async (stream: NodeJS.ReadableStream) => {
    stream.resume();

    await new Promise<void>((resolve, reject) => {
      stream.once("close", resolve);
      stream.once("end", resolve);
      stream.on("error", reject);
    });
  };

  const commandExists = async (containerId: string, command: string) => {
    const container = docker.getContainer(containerId);
    const exec = await container.exec({
      AttachStderr: true,
      AttachStdout: true,
      Cmd: ["which", command],
      Tty: false,
      User: "agent",
      WorkingDir: "/workspace"
    });
    const stream = await exec.start({
      Detach: false,
      Tty: false
    });
    await waitForExecStream(stream);

    const inspect = await exec.inspect();
    return inspect.ExitCode === 0;
  };

  const killAgentProcess = async (containerId: string, pidFile: string) => {
    if (!pidFilePattern.test(pidFile)) {
      return;
    }

    const container = docker.getContainer(containerId);
    const exec = await container.exec({
      AttachStderr: true,
      AttachStdout: true,
      Cmd: [
        "sh",
        "-c",
        [
          'pid="$(cat "$SANDPILOT_AGENT_PID_FILE" 2>/dev/null || true)"',
          'case "$pid" in ""|*[!0-9]*) exit 0 ;; esac',
          'kill -TERM "$pid" 2>/dev/null || true',
          "sleep 1",
          'kill -KILL "$pid" 2>/dev/null || true',
          'rm -f "$SANDPILOT_AGENT_PID_FILE"'
        ].join("\n")
      ],
      Env: [`SANDPILOT_AGENT_PID_FILE=${pidFile}`],
      Tty: false,
      User: "root",
      WorkingDir: "/workspace"
    });
    const stream = await exec.start({
      Detach: false,
      Tty: false
    });

    await waitForExecStream(stream);
  };

  return {
    commandExists,
    async isContainerRunning(containerId) {
      const inspect = await docker.getContainer(containerId).inspect();
      return Boolean(inspect.State?.Running);
    },
    async prepareCodexHome({ containerId, login, writableCodexHome }) {
      if (!isSafeWritableCodexHome(writableCodexHome)) {
        throw new Error("Unsafe Codex home path");
      }

      const run = async (user: string, script: string, env: string[]) => {
        const exec = await docker.getContainer(containerId).exec({
          AttachStderr: true,
          AttachStdout: true,
          Cmd: ["sh", "-c", script],
          Env: [`SANDPILOT_CODEX_HOME=${writableCodexHome}`, ...env],
          Tty: false,
          User: user,
          WorkingDir: "/"
        });

        await waitForExecStream(await exec.start({ Detach: false, Tty: false }));

        if ((await exec.inspect()).ExitCode !== 0) {
          throw new Error("Failed to prepare writable Codex home");
        }
      };

      await run("root", codexHomeDirectoryScript, []);
      await run("agent", createCodexHomePreparationScript(), [
        `SANDPILOT_CODEX_LOGIN=${login ?? ""}`
      ]);
    },
    async openAgent({
      codexHome,
      command,
      containerId,
      env = [],
      onClose,
      onData,
      user,
      workingDir
    }) {
      // Unique, so that stopping an old process never targets a resumed one.
      const pidFile = `${codexHome ?? "/tmp"}/sandpilot-${randomUUID()}.pid`;
      const container = docker.getContainer(containerId);
      const exec = await container.exec({
        AttachStderr: true,
        AttachStdin: true,
        AttachStdout: true,
        Cmd: [
          "sh",
          "-c",
          'echo $$ > "$SANDPILOT_AGENT_PID_FILE"; exec "$@"',
          "sandpilot-agent",
          ...command
        ],
        Env: [
          ...env,
          ...(codexHome ? [`CODEX_HOME=${codexHome}`] : []),
          "HOME=/home/agent",
          "SHELL=/bin/bash",
          `SANDPILOT_AGENT_PID_FILE=${pidFile}`,
          "TERM=xterm-256color"
        ],
        Tty: true,
        User: user,
        WorkingDir: workingDir
      });
      const stream = await exec.start({
        Detach: false,
        hijack: true,
        stdin: true,
        Tty: true
      });
      const resize = createExecResizer(exec);
      let closed = false;

      // Multi-byte characters can be split across chunks.
      const decoder = new StringDecoder("utf8");

      stream.on("data", (chunk: Buffer) => {
        const data = decoder.write(chunk);

        if (data) {
          onData(data);
        }
      });
      // Without a listener, a dropped Docker connection would end the process.
      stream.on("error", () => stream.destroy());
      stream.on("end", () => {
        closed = true;
        onClose();
      });
      stream.on("close", () => {
        if (!closed) {
          closed = true;
          onClose();
        }
      });

      return {
        close() {
          // The container may already be gone, in which case there is nothing to kill.
          void killAgentProcess(containerId, pidFile)
            .catch(() => undefined)
            .then(() => {
              stream.end();
              stream.destroy();
            });
        },
        resize(cols, rows) {
          void resize(cols, rows);
        },
        write(data) {
          stream.write(data);
        }
      };
    }
  };
};
