import Docker from "dockerode";
import type {
  DockerTerminalClient,
  DockerTerminalSession
} from "./terminal-service.js";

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
      const exec = await container.exec({
        AttachStderr: true,
        AttachStdin: true,
        AttachStdout: true,
        Cmd: command,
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
        resize(cols, rows) {
          void exec.resize({
            h: rows,
            w: cols
          });
        },
        write(data) {
          stream.write(data);
        }
      };
    }
  };
};

