import Docker from "dockerode";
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
import { sanitizeCodexAuthLine } from "../provider-auth/codex-auth-manager.js";
import { createSecretPathResolver } from "../secrets/secret-paths.js";

const containerCodexHome = "/home/agent/.codex";

export const sanitizeCodexSessionOutput = (data: string) => {
  return data
    .split(/\r?\n/)
    .map((line) => sanitizeCodexAuthLine(line))
    .filter((line) => line.length > 0)
    .join("\n");
};

export type CodexSessionProcess = {
  close(): void;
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
};

type CodexSessionManagerOptions = {
  dockerClient: DockerCodexSessionClient;
  secretsRoot?: string;
};

type StartInput = {
  agentSessionId: string;
  containerId: string;
  userId: string;
  workspaceId: string;
};

type ActiveSession = {
  process: CodexSessionProcess;
  subscribers: Set<(message: AgentSessionServerMessage) => void>;
  workspaceId: string;
};

export class CodexSessionManager {
  private readonly dockerClient: DockerCodexSessionClient;
  private readonly secretPaths: ReturnType<typeof createSecretPathResolver>;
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
    const publish = (message: AgentSessionServerMessage) => {
      for (const subscriber of subscribers) {
        subscriber(message);
      }
    };
    let process: CodexSessionProcess;

    try {
      process = await this.dockerClient.openCodex({
        agentSessionId,
        codexHome: containerCodexHome,
        command: ["codex"],
        containerId,
        onClose: () => {
          publish({
            type: "disconnected",
            message: "Codex session closed"
          });
          this.sessions.delete(agentSessionId);
          this.sessionByWorkspace.delete(workspaceId);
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

    return () => {
      session.subscribers.delete(subscriber);
    };
  }

  write(agentSessionId: string, data: string) {
    this.sessions.get(agentSessionId)?.process.write(data);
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
            "Open Settings > Providers and complete Codex device auth."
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
  }): Promise<RpcResult<{ ok: true }>> {
    if (!(await this.dockerClient.isContainerRunning(containerId))) {
      return {
        error: {
          code: "WORKSPACE_NOT_RUNNING",
          message: "Workspace container is not running."
        }
      };
    }

    if (!(await this.safeMount(containerId, userId))) {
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

    return { ok: true };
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
      const mount = await this.dockerClient.getCodexCredentialMount(
        containerId,
        containerCodexHome
      );

      if (!mount?.readOnly) {
        return null;
      }

      const expectedSource = this.expectedCodexHostDir(userId);
      const expected = path.resolve(expectedSource);
      const actual = path.resolve(mount.source);

      return expected === actual ? mount : null;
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

export const createDockerCodexSessionClient = (
  docker = new Docker()
): DockerCodexSessionClient => {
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

    await new Promise<void>((resolve, reject) => {
      stream.on("end", resolve);
      stream.on("error", reject);
    });

    const inspect = await exec.inspect();
    return inspect.ExitCode === 0;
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
    async openCodex({
      codexHome,
      command,
      containerId,
      onClose,
      onData,
      user,
      workingDir
    }) {
      const container = docker.getContainer(containerId);
      const exec = await container.exec({
        AttachStderr: true,
        AttachStdin: true,
        AttachStdout: true,
        Cmd: command,
        Env: [`CODEX_HOME=${codexHome}`],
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
      let closed = false;

      stream.on("data", (chunk: Buffer) => {
        onData(chunk.toString("utf8"));
      });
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
          stream.end();
        },
        write(data) {
          stream.write(data);
        }
      };
    }
  };
};
