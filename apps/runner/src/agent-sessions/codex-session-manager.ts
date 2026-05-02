import Docker from "dockerode";
import type {
  AgentSessionServerMessage,
  RpcResult,
  RunnerAgentSessionStopResponse,
  RunnerCodexSessionStartResponse
} from "@sandpilot/shared";
import { sanitizeCodexAuthLine } from "../provider-auth/codex-auth-manager.js";

const containerCodexHome = "/home/agent/.sandpilot/codex";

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
  hasCodexCredentialMount(containerId: string, target: string): Promise<boolean>;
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
};

type StartInput = {
  agentSessionId: string;
  containerId: string;
  workspaceId: string;
};

type ActiveSession = {
  process: CodexSessionProcess;
  subscribers: Set<(message: AgentSessionServerMessage) => void>;
  workspaceId: string;
};

export class CodexSessionManager {
  private readonly dockerClient: DockerCodexSessionClient;
  private readonly sessions = new Map<string, ActiveSession>();
  private readonly sessionByWorkspace = new Map<string, string>();

  constructor({ dockerClient }: CodexSessionManagerOptions) {
    this.dockerClient = dockerClient;
  }

  has(agentSessionId: string) {
    return this.sessions.has(agentSessionId);
  }

  async start({
    agentSessionId,
    containerId,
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

    if (
      !(await this.dockerClient.hasCodexCredentialMount(
        containerId,
        containerCodexHome
      ))
    ) {
      return {
        error: {
          code: "CODEX_CREDENTIAL_MOUNT_MISSING",
          message:
            "Codex credentials are not mounted in this workspace. Recreate the workspace after connecting Codex."
        }
      };
    }

    if (!(await this.dockerClient.commandExists(containerId, "codex"))) {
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
    const process = await this.dockerClient.openCodex({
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
}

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
    async hasCodexCredentialMount(containerId, target) {
      const inspect = await docker.getContainer(containerId).inspect();

      return inspect.Mounts.some((mount) => mount.Destination === target);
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
