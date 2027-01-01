import Docker from "dockerode";
import { randomUUID } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  agentNames,
  agentSessionNotRunningMessage,
  isWorktreeName,
  worktreeRoot,
  type AgentChatResponse,
  type AgentCredential,
  type AgentInputResponse,
  type AgentProvider,
  type AgentSessionNotice,
  type AgentSessionServerMessage,
  type CodexLogin,
  type DiagnosticCheck,
  type RpcResult,
  type RunnerAgentActivitiesResponse,
  type RunnerAgentAnswerRequest,
  type RunnerAgentChatRequest,
  type RunnerAgentPromptRequest,
  type RunnerAgentSessionStartRequest,
  type RunnerAgentSessionStartResponse,
  type RunnerAgentSessionStopResponse,
  type RunnerCodexSessionStartRequest,
  type RunnerCodexWorkspaceDiagnosticsResponse
} from "@sandpilot/shared";
import type { AgentChatReader } from "../agent-chat/agent-chat-reader.js";
import { createSecretPathResolver } from "../secrets/secret-paths.js";
import type { ModelAccess, OpenModelAccess } from "../workspace-network/workspace-network.js";
import { createExecResizer } from "../terminal/exec-resizer.js";
import { workspaceRoot } from "../workspace-files/file-paths.js";
import { agentLaunchFor, codexLaunchFor } from "./agent-commands.js";
import { createAgentInput } from "./agent-input.js";
import { sanitizeAgentOutput } from "./agent-output.js";
import {
  createAgentTerminal,
  defaultTerminalSize,
  removeTerminalQueries
} from "./agent-terminal.js";
import { createAttentionDetector } from "./attention-detector.js";

const writableCodexHomeRoot = "/home/agent/.sandpilot/codex-home";
/** Every agent writes its process id into a file of its own. */
const allPidFiles = `/tmp/sandpilot-*.pid ${writableCodexHomeRoot}/*/sandpilot-*.pid`;
const safeSessionSegmentPattern = /^[A-Za-z0-9_-]+$/;
const maxBufferedSessionMessages = 200;
// The longest prompt has 20,000 characters.
const maxWaitingInput = 1_000_000;

export type AgentSessionProcess = {
  /** Resolves when the agent has ended. */
  close(): Promise<void> | void;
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
    /** The agent cannot print more until the returned promise resolves. */
    onData: (data: string) => Promise<void>;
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
  readChat?: AgentChatReader;
  secretsRoot?: string;
};

/** Where an agent works. Only one can run in a folder, because they would mix their changes. */
type AgentFolder = {
  containerId: string;
  workspaceId: string;
  /** Null for the project folder. */
  worktree: string | null;
};

type LaunchInput = {
  agentSessionId: string;
  apiKey?: string;
  folder: AgentFolder;
  open: (
    handlers: Pick<
      Parameters<DockerAgentSessionClient["openAgent"]>[0],
      "containerId" | "onClose" | "onData" | "user" | "workingDir"
    >
  ) => Promise<AgentSessionProcess>;
  /** True when the agent starts with a task. */
  prompted: boolean;
  provider: AgentProvider;
  /** Called once, when the session has ended or did not start. */
  release?: () => void;
};

type ActiveSession = {
  attention: ReturnType<typeof createAttentionDetector>;
  folder: AgentFolder;
  input: ReturnType<typeof createAgentInput>;
  outputBuffer: AgentSessionServerMessage[];
  process: AgentSessionProcess;
  subscribers: Set<(message: AgentSessionServerMessage) => void>;
  terminal: ReturnType<typeof createAgentTerminal>;
};

const keyOf = ({ workspaceId, worktree }: AgentFolder) => `${workspaceId}/${worktree ?? ""}`;

export class AgentSessionManager {
  private readonly attention: AgentSessionManagerOptions["attention"];
  private readonly noticeListeners = new Set<(notice: AgentSessionNotice) => void>();
  private readonly dockerClient: DockerAgentSessionClient;
  private readonly openModelAccess: AgentSessionManagerOptions["openModelAccess"];
  private readonly readChat: AgentSessionManagerOptions["readChat"];
  private readonly secretPaths: ReturnType<typeof createSecretPathResolver>;
  // Starts at the current time so that it keeps increasing after a restart.
  private lastSeq = Date.now() * 1000;
  private readonly sessions = new Map<string, ActiveSession>();
  private readonly sessionByFolder = new Map<string, string>();
  // Opening a process takes a while, and a second request must not start another one.
  private readonly startingFolders = new Map<string, AgentFolder>();

  constructor({
    attention,
    dockerClient,
    openModelAccess,
    readChat,
    secretsRoot = ".sandpilot/secrets"
  }: AgentSessionManagerOptions) {
    this.attention = attention;
    this.dockerClient = dockerClient;
    this.openModelAccess = openModelAccess;
    this.readChat = readChat;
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

  private notify(notice: AgentSessionNotice) {
    for (const listener of this.noticeListeners) {
      listener(notice);
    }
  }

  /** Starts Codex with the login of an account, or with an API key that stays here. */
  async startCodex({
    accountId,
    agentSessionId,
    containerId,
    credential,
    prompt = null,
    resume = false,
    userId,
    workspaceId,
    worktree = null
  }: RunnerCodexSessionStartRequest): Promise<RpcResult<RunnerAgentSessionStartResponse>> {
    const folder = { containerId, workspaceId, worktree };

    return this.reserve("CODEX", folder, async () => {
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
        const { command, env } = codexLaunchFor({
          modelUrl: access?.baseUrl ?? null,
          prompt,
          resume
        });

        return {
          agentSessionId,
          folder,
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
              env
            });
          },
          prompted: Boolean(prompt)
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
    prompt = null,
    provider,
    providerSessionId,
    workspaceId,
    worktree = null
  }: RunnerAgentSessionStartRequest): Promise<RpcResult<RunnerAgentSessionStartResponse>> {
    const folder = { containerId, workspaceId, worktree };

    return this.reserve(provider, folder, async () => {
      const agentLaunch = agentLaunchFor({
        loginProfile,
        modelProvider: credential?.modelProvider ?? null,
        prompt,
        provider,
        providerSessionId
      });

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
        folder,
        open: (handlers) =>
          this.dockerClient.openAgent({
            ...handlers,
            command: agentLaunch.command,
            env: agentLaunch.env(access?.baseUrl ?? null)
          }),
        prompted: Boolean(prompt)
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
    ) => Pick<LaunchInput, "agentSessionId" | "folder" | "open" | "prompted">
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
    provider: AgentProvider,
    folder: AgentFolder,
    start: () => Promise<RpcResult<RunnerAgentSessionStartResponse>>
  ): Promise<RpcResult<RunnerAgentSessionStartResponse>> {
    const key = keyOf(folder);

    if (folder.worktree !== null && !isWorktreeName(folder.worktree)) {
      return startFailed(provider);
    }

    if (this.sessionByFolder.has(key) || this.startingFolders.has(key)) {
      return {
        error: {
          code: "AGENT_SESSION_ALREADY_RUNNING",
          message:
            "An agent already works in this folder. Stop it first, or give the new one a branch of its own."
        }
      };
    }

    this.startingFolders.set(key, folder);

    try {
      return await start();
    } finally {
      this.startingFolders.delete(key);
    }
  }

  private async launch({
    agentSessionId,
    apiKey,
    folder,
    open,
    prompted,
    provider,
    release
  }: LaunchInput): Promise<RpcResult<RunnerAgentSessionStartResponse>> {
    const subscribers = new Set<(message: AgentSessionServerMessage) => void>();
    const outputBuffer: AgentSessionServerMessage[] = [];
    const attention = createAttentionDetector({
      ...this.attention,
      onAttention: () => {
        void input.state().then(({ activity }) =>
          this.notify({
            agentSessionId,
            ...(activity === "ASKING" ? { asking: true } : {}),
            type: "attention"
          })
        );
      },
      prompted
    });
    const terminal = createAgentTerminal((reply) => process?.write(reply));
    const input = createAgentInput({
      redact: (text) => sanitizeAgentOutput(text, apiKey),
      terminal,
      write: (data) => {
        attention.input(data);
        process?.write(data);
      }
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
    let process: AgentSessionProcess | undefined;

    try {
      process = await open({
        containerId: folder.containerId,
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
            this.sessionByFolder.delete(keyOf(folder));
            this.notify({ agentSessionId, type: "ended" });
          }
        },
        onData: (data) => {
          const drawn = terminal.write(data);
          const sanitizedData = removeTerminalQueries(sanitizeAgentOutput(data, apiKey));

          if (sanitizedData) {
            attention.output();
            publish({
              type: "output",
              data: sanitizedData
            });
          }

          return drawn;
        },
        user: "agent",
        workingDir: folder.worktree ? `${worktreeRoot}/${folder.worktree}` : workspaceRoot
      });
    } catch {
      release?.();
      return startFailed(provider);
    }

    process.resize(defaultTerminalSize.cols, defaultTerminalSize.rows);
    this.sessions.set(agentSessionId, {
      attention,
      folder,
      input,
      outputBuffer,
      process,
      subscribers,
      terminal
    });
    this.sessionByFolder.set(keyOf(folder), agentSessionId);

    publish({
      type: "connected"
    });

    return {
      processId: agentSessionId,
      status: "RUNNING"
    };
  }

  stop(agentSessionId: string): RunnerAgentSessionStopResponse {
    void this.end(agentSessionId);

    return {
      status: "STOPPED"
    };
  }

  /** Agents run in containers, and would go on there when the runner ends. */
  async stopAll() {
    await Promise.all(Array.from(this.sessions.keys(), (id) => this.end(id)));
  }

  private end(agentSessionId: string) {
    const session = this.sessions.get(agentSessionId);

    if (!session) {
      return;
    }

    session.attention.stop();
    // Removed first, because a session that ends by itself is reported.
    this.sessions.delete(agentSessionId);
    this.sessionByFolder.delete(keyOf(session.folder));

    return session.process.close();
  }

  status(agentSessionId: string): RunnerAgentSessionStopResponse | {
    status: "RUNNING";
  } {
    return {
      status: this.sessions.has(agentSessionId) ? "RUNNING" : "STOPPED"
    };
  }

  /** What every running agent of a workspace does right now. */
  async activities(workspaceId: string): Promise<RunnerAgentActivitiesResponse> {
    const states = Array.from(this.sessions)
      .filter(([, { folder }]) => folder.workspaceId === workspaceId)
      .map(async ([agentSessionId, { input }]) => [
        agentSessionId,
        (await input.state()).activity
      ]);

    return { activities: Object.fromEntries(await Promise.all(states)) };
  }

  /** True while an agent runs in this folder, or is about to. */
  isWorkingIn(containerId: string, worktree: string) {
    return [
      ...Array.from(this.sessions.values(), ({ folder }) => folder),
      ...this.startingFolders.values()
    ].some((folder) => folder.containerId === containerId && folder.worktree === worktree);
  }

  /** Reads the recorded conversation, also of a session that has ended. */
  async chat({
    agentSessionId,
    containerId,
    cursor = null,
    provider,
    providerSessionId
  }: RunnerAgentChatRequest): Promise<RpcResult<AgentChatResponse>> {
    if (!this.readChat || !safeSessionSegmentPattern.test(agentSessionId)) {
      return chatFailed;
    }

    // The state comes first: what the agent wrote before it stopped is then in the answer.
    const state = await this.sessions.get(agentSessionId)?.input.state();

    try {
      const conversation = await this.readChat({
        codexHome: `${writableCodexHomeRoot}/${agentSessionId}`,
        containerId,
        conversation: providerSessionId ?? agentSessionId,
        cursor,
        provider
      });

      return {
        ...conversation,
        activity: state?.activity ?? null,
        question: state?.question ?? null
      };
    } catch {
      return (await this.safeBoolean(() => this.dockerClient.isContainerRunning(containerId)))
        ? chatFailed
        : notRunningError;
    }
  }

  async prompt({
    agentSessionId,
    prompt
  }: RunnerAgentPromptRequest): Promise<RpcResult<AgentInputResponse>> {
    return this.sessions.get(agentSessionId)?.input.prompt(prompt) ?? sessionNotRunning;
  }

  async answer({
    agentSessionId,
    ...answer
  }: RunnerAgentAnswerRequest): Promise<RpcResult<AgentInputResponse>> {
    return this.sessions.get(agentSessionId)?.input.answer(answer) ?? sessionNotRunning;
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
    this.sessions.get(agentSessionId)?.input.write(data);
  }

  resize(agentSessionId: string, cols: number, rows: number) {
    const session = this.sessions.get(agentSessionId);

    session?.terminal.resize(cols, rows);
    session?.process.resize(cols, rows);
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

const sessionNotRunning = {
  error: {
    code: "AGENT_SESSION_NOT_RUNNING" as const,
    message: `${agentSessionNotRunningMessage}. Resume it first.`
  }
};

const chatFailed = {
  error: {
    code: "AGENT_CHAT_UNAVAILABLE" as const,
    message: "The conversation could not be read. The terminal still shows it."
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

/** Ends the agents of some files. It runs as their user, who can read what started them. */
export const agentEndScript = [
  'pids=""',
  "for file in $SANDPILOT_AGENT_PID_FILES; do",
  '  [ -f "$file" ] || continue',
  '  pid="$(cat "$file")"',
  // Process ids are used again, for example after the container restarts.
  '  if tr "\\0" "\\n" < "/proc/$pid/environ" 2>/dev/null | grep -qxF "SANDPILOT_AGENT_PID_FILE=$file"; then',
  '    kill -TERM "$pid" && pids="$pids $pid"',
  "  fi",
  '  rm -f "$file"',
  "done",
  "for attempt in $(seq 20); do",
  '  running=""',
  '  for pid in $pids; do kill -0 "$pid" 2>/dev/null && running=1; done',
  '  [ -n "$running" ] || exit 0',
  "  sleep 0.1",
  "done",
  "kill -KILL $pids 2>/dev/null"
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

  // What has to end in a container before another agent starts there.
  const endings = new Map<string, Promise<void>>();

  const endAgents = (containerId: string, pidFiles: string) => {
    const run = async () => {
      const exec = await docker.getContainer(containerId).exec({
        AttachStderr: true,
        AttachStdout: true,
        Cmd: ["sh", "-c", agentEndScript],
        Env: [`SANDPILOT_AGENT_PID_FILES=${pidFiles}`],
        Tty: false,
        User: "agent",
        WorkingDir: "/"
      });

      await waitForExecStream(await exec.start({ Detach: false, Tty: false }));
    };
    // The container may already be gone, and every process with it.
    const ending = run().catch(() => undefined);
    const earlier = endings.get(containerId);
    endings.set(containerId, earlier ? earlier.then(() => ending) : ending);

    return ending;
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
      // A runner that was killed could not end its agents, which then go on unseen.
      await (endings.get(containerId) ?? endAgents(containerId, allPidFiles));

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
      let ending: Promise<void> | undefined;
      const end = () => (ending ??= endAgents(containerId, pidFile));
      let closed = false;
      const onEnd = () => {
        if (!closed) {
          closed = true;
          // Only the connection can be lost, while the agent goes on.
          void end();
          onClose();
        }
      };

      // Multi-byte characters can be split across chunks.
      const decoder = new StringDecoder("utf8");

      stream.on("data", (chunk: Buffer) => {
        const data = decoder.write(chunk);

        if (data) {
          stream.pause();
          void onData(data).finally(() => stream.resume());
        }
      });
      // Without a listener, a dropped Docker connection would end the process.
      stream.on("error", () => stream.destroy());
      stream.on("end", onEnd);
      stream.on("close", onEnd);

      return {
        async close() {
          await end();
          stream.end();
          stream.destroy();
        },
        resize(cols, rows) {
          void resize(cols, rows);
        },
        write(data) {
          // An agent that does not read its input could otherwise fill the memory with it.
          if (stream.writableLength < maxWaitingInput) {
            stream.write(data);
          }
        }
      };
    }
  };
};
