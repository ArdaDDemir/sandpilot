import Docker from "dockerode";
import { randomUUID } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { access } from "node:fs/promises";
import path from "node:path";
import type {
  AgentSessionServerMessage,
  DiagnosticCheck,
  RpcResult,
  RunnerAgentSessionStopResponse,
  RunnerCodexWorkspaceDiagnosticsResponse,
  RunnerCodexSessionStartResponse
} from "@sandpilot/shared";
import { createSecretPathResolver } from "../secrets/secret-paths.js";
import { createExecResizer } from "../terminal/exec-resizer.js";

const legacyCredentialMountTarget = "/home/agent/.codex";
const credentialMountTarget = "/home/agent/.sandpilot/provider-auth/codex";
const writableCodexHomeRoot = "/home/agent/.sandpilot/codex-home";
const safeSessionSegmentPattern = /^[A-Za-z0-9_-]+$/;
const dockerDesktopWindowsMountPattern =
  /^\/(?:run\/desktop\/mnt\/host|host_mnt)\/([a-z])\/(.+)$/iu;
const maxBufferedSessionMessages = 200;
const escapeCharacter = String.fromCharCode(27);
const bellCharacter = String.fromCharCode(7);
// Matches credential values, not words such as "secret" that appear in ordinary code.
const credentialPatterns = [
  /("(?:access_token|refresh_token|id_token|token|OPENAI_API_KEY)"\s*:\s*")[^"]+/gi,
  /(\bbearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi,
  /(\b)eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+/g,
  /(\b)(?:sk-[\w-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})/g
];

export const normalizeMountPathForComparison = (value: string) => {
  const dockerDesktopWindowsMount = dockerDesktopWindowsMountPattern.exec(
    value.replaceAll("\\", "/")
  );

  if (dockerDesktopWindowsMount) {
    const [, drive, rest] = dockerDesktopWindowsMount;
    return path.win32
      .resolve(`${drive.toUpperCase()}:\\${rest.replaceAll("/", "\\")}`)
      .toLowerCase();
  }

  if (/^[a-z]:[\\/]/iu.test(value)) {
    return path.win32.resolve(value).toLowerCase();
  }

  return path.resolve(value);
};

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

export const sanitizeCodexSessionOutput = (data: string) =>
  credentialPatterns.reduce(
    (output, pattern) => output.replace(pattern, "$1[redacted]"),
    stripOscCodes(data)
  );

export type CodexSessionProcess = {
  close(): void;
  resize(cols: number, rows: number): void;
  write(data: string): void;
};

export type DockerCodexSessionClient = {
  commandExists(containerId: string, command: string): Promise<boolean>;
  getCodexCredentialMount(
    containerId: string,
    target: string
  ): Promise<{ source: string; readOnly: boolean } | null>;
  isContainerRunning(containerId: string): Promise<boolean>;
  openCodex(input: {
    agentSessionId: string;
    codexHome: string;
    command: string[];
    containerId: string;
    onClose: () => void;
    onData: (data: string) => void;
    user: string;
    workingDir: string;
    workspaceId: string;
  }): Promise<CodexSessionProcess>;
  prepareCodexHome?(input: {
    containerId: string;
    resume: boolean;
    sourceCodexHome: string;
    user: string;
    writableCodexHome: string;
  }): Promise<void>;
};

type CodexSessionManagerOptions = {
  dockerClient: DockerCodexSessionClient;
  secretsRoot?: string;
};

type StartInput = {
  agentSessionId: string;
  containerId: string;
  resumeProviderSessionId?: string | null;
  userId: string;
  workspaceId: string;
};

type ActiveSession = {
  outputBuffer: AgentSessionServerMessage[];
  process: CodexSessionProcess;
  subscribers: Set<(message: AgentSessionServerMessage) => void>;
  workspaceId: string;
};

export class CodexSessionManager {
  private readonly dockerClient: DockerCodexSessionClient;
  private readonly secretPaths: ReturnType<typeof createSecretPathResolver>;
  // Starts at the current time so that it keeps increasing after a restart.
  private lastSeq = Date.now() * 1000;
  private readonly sessions = new Map<string, ActiveSession>();
  private readonly sessionByWorkspace = new Map<string, string>();

  constructor({
    dockerClient,
    secretsRoot = ".sandpilot/secrets"
  }: CodexSessionManagerOptions) {
    this.dockerClient = dockerClient;
    this.secretPaths = createSecretPathResolver({ secretsRoot });
  }

  has(agentSessionId: string) {
    return this.sessions.has(agentSessionId);
  }

  async start({
    agentSessionId,
    containerId,
    resumeProviderSessionId,
    userId,
    workspaceId
  }: StartInput): Promise<RpcResult<RunnerCodexSessionStartResponse>> {
    if (this.sessionByWorkspace.has(workspaceId)) {
      return {
        error: {
          code: "AGENT_SESSION_ALREADY_RUNNING",
          message: "A Codex session is already running for this workspace"
        }
      };
    }

    const readiness = await this.checkReadiness({ containerId, userId });

    if ("error" in readiness) {
      return readiness;
    }

    if (!safeSessionSegmentPattern.test(agentSessionId)) {
      return {
        error: {
          code: "AGENT_SESSION_START_FAILED",
          message: "Failed to start Codex session."
        }
      };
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

    const subscribers = new Set<(message: AgentSessionServerMessage) => void>();
    const outputBuffer: AgentSessionServerMessage[] = [];
    const writableCodexHome = `${writableCodexHomeRoot}/${agentSessionId}`;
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
    let process: CodexSessionProcess;

    try {
      await this.dockerClient.prepareCodexHome?.({
        containerId,
        resume: Boolean(resumeProviderSessionId),
        sourceCodexHome: readiness.ok.credentialMountTarget,
        user: "agent",
        writableCodexHome
      });

      process = await this.dockerClient.openCodex({
        agentSessionId,
        codexHome: writableCodexHome,
        command: resumeProviderSessionId
          ? ["codex", "resume", resumeProviderSessionId, "--no-alt-screen"]
          : ["codex", "--no-alt-screen"],
        containerId,
        onClose: () => {
          publish({
            type: "disconnected",
            message: "Codex session closed"
          });

          // A stopped process can close after the same session was resumed.
          if (this.sessions.get(agentSessionId)?.subscribers === subscribers) {
            this.sessions.delete(agentSessionId);
            this.sessionByWorkspace.delete(workspaceId);
          }
        },
        onData: (data) => {
          const sanitizedData = sanitizeCodexSessionOutput(data);

          if (!sanitizedData) {
            return;
          }

          publish({
            type: "output",
            data: sanitizedData
          });
        },
        user: "agent",
        workingDir: "/workspace",
        workspaceId
      });
    } catch {
      return {
        error: {
          code: "AGENT_SESSION_START_FAILED",
          message: "Failed to start Codex session."
        }
      };
    }

    this.sessions.set(agentSessionId, {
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
      session.process.close();
      this.sessions.delete(agentSessionId);
      this.sessionByWorkspace.delete(session.workspaceId);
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
        message: "Codex session is not running"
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
    this.sessions.get(agentSessionId)?.process.write(data);
  }

  resize(agentSessionId: string, cols: number, rows: number) {
    this.sessions.get(agentSessionId)?.process.resize(cols, rows);
  }

  async diagnostics({
    containerId,
    userId
  }: {
    containerId: string;
    userId: string;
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

    const mount = containerRunning
      ? await this.safeMount(containerId, userId)
      : null;
    checks.push(
      mount
        ? ok(
            "codex-credential-mount",
            "Codex credential mount",
            "This user's Codex credential directory is mounted read-only."
          )
        : error(
            "codex-credential-mount",
            "Codex credential mount",
            "This user's Codex credential directory is not mounted in the workspace.",
            "Connect Codex, then recreate this workspace so the read-only credential mount is present."
          )
    );

    const credentials = await this.userCredentialFileExists(userId);
    checks.push(
      credentials
        ? ok(
            "codex-credentials",
            "Codex credentials",
            "Codex auth files exist for this user."
          )
        : error(
            "codex-credentials",
            "Codex credentials",
            "Codex auth files were not found for this user.",
            "Open Providers and connect Codex."
          )
    );

    return { checks };
  }

  private async checkReadiness({
    containerId,
    userId
  }: {
    containerId: string;
    userId: string;
  }): Promise<RpcResult<{ ok: { credentialMountTarget: string } }>> {
    if (!(await this.dockerClient.isContainerRunning(containerId))) {
      return {
        error: {
          code: "WORKSPACE_NOT_RUNNING",
          message: "Workspace container is not running."
        }
      };
    }

    const credentialMount = await this.safeMount(containerId, userId);

    if (!credentialMount) {
      return {
        error: {
          code: "CODEX_CREDENTIAL_MOUNT_MISSING",
          message:
            "Codex credentials are not mounted in this workspace. Recreate the workspace after connecting Codex."
        }
      };
    }

    if (!(await this.userCredentialFileExists(userId))) {
      return {
        error: {
          code: "CODEX_CREDENTIALS_NOT_FOUND",
          message: "Codex credentials were not found for this user."
        }
      };
    }

    return {
      ok: {
        credentialMountTarget: credentialMount.target
      }
    };
  }

  private async safeBoolean(check: () => Promise<boolean>) {
    try {
      return await check();
    } catch {
      return false;
    }
  }

  private async safeMount(containerId: string, userId: string) {
    try {
      const mounts = await Promise.all(
        [credentialMountTarget, legacyCredentialMountTarget].map(async (target) => ({
          mount: await this.dockerClient.getCodexCredentialMount(containerId, target),
          target
        }))
      );
      const mountedCredential = mounts.find(({ mount }) => mount?.readOnly);

      if (!mountedCredential?.mount) {
        return null;
      }

      const expectedSource = this.expectedCodexHostDir(userId);
      const expected = normalizeMountPathForComparison(expectedSource);
      const actual = normalizeMountPathForComparison(mountedCredential.mount.source);

      return expected === actual
        ? {
            ...mountedCredential.mount,
            target: mountedCredential.target
          }
        : null;
    } catch {
      return null;
    }
  }

  private async userCredentialFileExists(userId: string) {
    try {
      await access(path.join(this.expectedCodexHostDir(userId), "auth.json"));
      return true;
    } catch {
      return false;
    }
  }

  private expectedCodexHostDir(userId: string) {
    return this.secretPaths.providerDir(userId, "codex");
  }
}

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

export const createCodexHomePreparationScript = () =>
  [
    "set -eu",
    // Resuming needs the conversation that Codex stored here. Its own auth file may
    // also be newer than the mounted one, because Codex refreshes tokens.
    'if [ "${SANDPILOT_CODEX_RESUME:-0}" = 1 ]; then copy=-au; else copy=-a; rm -rf "$SANDPILOT_CODEX_HOME"; fi',
    'mkdir -p "$SANDPILOT_CODEX_HOME"',
    'cp "$copy" "$SANDPILOT_CODEX_SOURCE"/. "$SANDPILOT_CODEX_HOME"/',
    'config_file="$SANDPILOT_CODEX_HOME/config.toml"',
    'touch "$config_file"',
    'if ! grep -Eq \'^\\[projects\\."/workspace"\\]\' "$config_file"; then',
    '  printf \'\\n[projects."/workspace"]\\ntrust_level = "trusted"\\n\' >> "$config_file"',
    "fi",
    'chown -R "$SANDPILOT_CODEX_USER:$SANDPILOT_CODEX_USER" "$SANDPILOT_CODEX_HOME"',
    'chmod -R go-rwx "$SANDPILOT_CODEX_HOME"'
  ].join("\n");

export const createDockerCodexSessionClient = (
  docker = new Docker()
): DockerCodexSessionClient => {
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

  const killCodexProcess = async (containerId: string, pidFile: string) => {
    if (!isSafeWritableCodexHome(pidFile)) {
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
          'pid="$(cat "$SANDPILOT_CODEX_PID_FILE" 2>/dev/null || true)"',
          'case "$pid" in ""|*[!0-9]*) exit 0 ;; esac',
          'kill -TERM "$pid" 2>/dev/null || true',
          "sleep 1",
          'kill -KILL "$pid" 2>/dev/null || true',
          'rm -f "$SANDPILOT_CODEX_PID_FILE"'
        ].join("\n")
      ],
      Env: [`SANDPILOT_CODEX_PID_FILE=${pidFile}`],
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
    async getCodexCredentialMount(containerId, target) {
      const inspect = await docker.getContainer(containerId).inspect();
      const mount = inspect.Mounts.find((item) => item.Destination === target);

      return mount
        ? {
            readOnly: mount.RW === false,
            source: mount.Source
          }
        : null;
    },
    async isContainerRunning(containerId) {
      const inspect = await docker.getContainer(containerId).inspect();
      return Boolean(inspect.State?.Running);
    },
    async prepareCodexHome({
      containerId,
      resume,
      sourceCodexHome,
      user,
      writableCodexHome
    }) {
      if (
        ![credentialMountTarget, legacyCredentialMountTarget].includes(
          sourceCodexHome
        ) ||
        !isSafeWritableCodexHome(writableCodexHome)
      ) {
        throw new Error("Unsafe Codex credential path");
      }

      const container = docker.getContainer(containerId);
      const exec = await container.exec({
        AttachStderr: true,
        AttachStdout: true,
        Cmd: [
          "sh",
          "-c",
          createCodexHomePreparationScript()
        ],
        Env: [
          `SANDPILOT_CODEX_HOME=${writableCodexHome}`,
          `SANDPILOT_CODEX_RESUME=${resume ? 1 : 0}`,
          `SANDPILOT_CODEX_SOURCE=${sourceCodexHome}`,
          `SANDPILOT_CODEX_USER=${user}`
        ],
        Tty: false,
        User: "root",
        WorkingDir: "/workspace"
      });
      const stream = await exec.start({
        Detach: false,
        Tty: false
      });

      await waitForExecStream(stream);

      const inspect = await exec.inspect();

      if (inspect.ExitCode !== 0) {
        throw new Error("Failed to prepare writable Codex home");
      }
    },
    async openCodex({
      codexHome,
      command,
      containerId,
      onClose,
      onData,
      user,
      workingDir
    }) {
      // Unique, so that stopping an old process never targets a resumed one.
      const pidFile = `${codexHome}/sandpilot-${randomUUID()}.pid`;
      const container = docker.getContainer(containerId);
      const exec = await container.exec({
        AttachStderr: true,
        AttachStdin: true,
        AttachStdout: true,
        Cmd: [
          "sh",
          "-c",
          'echo $$ > "$SANDPILOT_CODEX_PID_FILE"; exec "$@"',
          "sandpilot-codex",
          ...command
        ],
        Env: [
          `CODEX_HOME=${codexHome}`,
          "HOME=/home/agent",
          "SHELL=/bin/bash",
          `SANDPILOT_CODEX_PID_FILE=${pidFile}`,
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
          void killCodexProcess(containerId, pidFile)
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
