import Docker from "dockerode";
import { PassThrough } from "node:stream";
import type {
  DockerWorkspacePreviewClient,
  PreviewFetchResult
} from "./preview-service.js";

type CommandResult = {
  exitCode: number;
  stdout: Buffer;
  stderr: string;
};

const portCheckScript = String.raw`
const net = require("node:net");
const port = Number(process.argv[1]);
const socket = net.createConnection({ host: "127.0.0.1", port });
socket.setTimeout(1200);
socket.on("connect", () => {
  socket.destroy();
  process.exit(0);
});
socket.on("timeout", () => {
  socket.destroy();
  process.exit(1);
});
socket.on("error", () => process.exit(1));
`;

export const createDockerWorkspacePreviewClient = (
  docker = new Docker()
): DockerWorkspacePreviewClient => {
  const runContainerCommand = async (
    containerId: string,
    command: string[]
  ): Promise<CommandResult> => {
    const container = docker.getContainer(containerId);
    const exec = await container.exec({
      AttachStderr: true,
      AttachStdout: true,
      Cmd: command,
      Tty: false,
      User: "agent",
      WorkingDir: "/workspace"
    });
    const stream = await exec.start({
      Detach: false,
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

    const inspect = await exec.inspect();

    return {
      exitCode: inspect.ExitCode ?? 1,
      stdout: Buffer.concat(stdoutChunks),
      stderr: Buffer.concat(stderrChunks).toString("utf8")
    };
  };

  const parseCurlResponse = (buffer: Buffer): PreviewFetchResult => {
    const separator = Buffer.from("\r\n\r\n");
    const separatorIndex = buffer.indexOf(separator);

    if (separatorIndex === -1) {
      return {
        body: buffer,
        headers: {
          "content-type": "application/octet-stream"
        },
        statusCode: 200
      };
    }

    const rawHeaders = buffer.slice(0, separatorIndex).toString("utf8");
    const body = buffer.slice(separatorIndex + separator.length);
    const headerLines = rawHeaders.split(/\r?\n/u);
    const statusMatch = headerLines[0]?.match(/^HTTP\/\d(?:\.\d)?\s+(\d+)/u);
    const headers: Record<string, string> = {};

    for (const line of headerLines.slice(1)) {
      const index = line.indexOf(":");

      if (index > 0) {
        const name = line.slice(0, index).trim().toLowerCase();
        const value = line.slice(index + 1).trim();

        if (!["connection", "content-length", "transfer-encoding"].includes(name)) {
          headers[name] = value;
        }
      }
    }

    return {
      body,
      headers,
      statusCode: statusMatch ? Number.parseInt(statusMatch[1] ?? "200", 10) : 200
    };
  };

  return {
    async fetchHttp({ containerId, internalPort, path }) {
      const url = `http://127.0.0.1:${internalPort}${path}`;
      const result = await runContainerCommand(containerId, [
        "curl",
        "--include",
        "--silent",
        "--show-error",
        "--max-time",
        "15",
        url
      ]);

      if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || "Preview request failed");
      }

      return parseCurlResponse(result.stdout);
    },
    async isContainerRunning(containerId) {
      const inspect = await docker.getContainer(containerId).inspect();
      return Boolean(inspect.State?.Running);
    },
    async isPortListening({ containerId, internalPort }) {
      const result = await runContainerCommand(containerId, [
        "node",
        "-e",
        portCheckScript,
        String(internalPort)
      ]);

      return result.exitCode === 0;
    }
  };
};
