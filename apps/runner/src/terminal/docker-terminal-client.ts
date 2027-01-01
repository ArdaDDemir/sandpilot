import Docker from "dockerode";
import { randomUUID } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import type {
  DockerTerminalClient,
  DockerTerminalSession
} from "./terminal-service.js";
import { createExecResizer } from "./exec-resizer.js";
import { createShellCleanupCommand, createShellCommand } from "./shell-commands.js";

const endIdleShells = async (
  container: Docker.Container,
  terminalIdEnv: string,
  user: string
) => {
  try {
    const exec = await container.exec({
      Cmd: createShellCleanupCommand(),
      Env: [terminalIdEnv],
      User: user
    });
    await exec.start({ Detach: true });
  } catch {
    // The container has stopped or is gone, and its shells with it.
  }
};

export const createDockerTerminalClient = (
  docker = new Docker()
): DockerTerminalClient => {
  return {
    async openShell({
      command,
      containerId,
      onClose,
      onData,
      user,
      workingDir
    }): Promise<DockerTerminalSession> {
      const container = docker.getContainer(containerId);
      const terminalIdEnv = `SANDPILOT_TERMINAL_ID=${randomUUID()}`;
      const exec = await container.exec({
        AttachStderr: true,
        AttachStdin: true,
        AttachStdout: true,
        Cmd: createShellCommand(command),
        Env: ["TERM=xterm-256color", terminalIdEnv],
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
          stream.end();
          void endIdleShells(container, terminalIdEnv, user);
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

