import Docker from "dockerode";
import { PassThrough } from "node:stream";
import type { DockerWorkspaceExecClient } from "./exec-service.js";

export const createDockerWorkspaceExecClient = (
  docker = new Docker()
): DockerWorkspaceExecClient => {
  const waitForExitCode = async (exec: Docker.Exec) => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const inspect = await exec.inspect();

      if (inspect.ExitCode !== null && inspect.ExitCode !== undefined) {
        return inspect.ExitCode;
      }

      await new Promise((resolve) => {
        setTimeout(resolve, 25);
      });
    }

    return 1;
  };

  return {
    async exec({ argv, containerId }) {
      const container = docker.getContainer(containerId);
      const exec = await container.exec({
        AttachStderr: true,
        AttachStdin: false,
        AttachStdout: true,
        Cmd: argv,
        Tty: false,
        User: "agent",
        WorkingDir: "/workspace"
      });
      const stream = await exec.start({
        Detach: false,
        hijack: false,
        stdin: false,
        Tty: false
      });
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];

      stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
      stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
      docker.modem.demuxStream(stream, stdout, stderr);

      await new Promise<void>((resolve, reject) => {
        stream.on("end", resolve);
        stream.on("close", resolve);
        stream.on("error", reject);
      });

      return {
        exitCode: await waitForExitCode(exec),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        stdout: Buffer.concat(stdoutChunks).toString("utf8")
      };
    }
  };
};
