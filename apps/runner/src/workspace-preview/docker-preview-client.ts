import Docker from "dockerode";
import { PassThrough } from "node:stream";
import { listeningPortsScript } from "./listening-ports.js";
import type {
  DockerWorkspacePreviewClient,
  PreviewFetchResult
} from "./preview-service.js";

type CommandResult = {
  exitCode: number;
  stdout: Buffer;
  stderr: string;
};

// Responses are held in memory twice on the way to the browser.
const maxPreviewBytes = 32 * 1024 * 1024;

// Dev servers often listen on ::1 only. Node.js skips that address for localhost when the
// container has no other IPv6 address, but bash tries every address, as the tunnel does.
const portCheckScript = 'exec 3<>"/dev/tcp/localhost/$1"';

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

    let receivedBytes = 0;

    stdout.on("data", (chunk: Buffer) => {
      receivedBytes += chunk.length;

      if (receivedBytes > maxPreviewBytes) {
        stdoutChunks.length = 0;
        stream.destroy();
        return;
      }

      stdoutChunks.push(chunk);
    });
    stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
    docker.modem.demuxStream(stream, stdout, stderr);

    await new Promise<void>((resolve, reject) => {
      stream.on("end", resolve);
      stream.on("close", resolve);
      stream.on("error", reject);
    });

    if (receivedBytes > maxPreviewBytes) {
      throw new Error("The response is larger than the 32 MB preview limit");
    }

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
    const headers: Record<string, string | string[]> = {};
    const cookies: string[] = [];

    for (const line of headerLines.slice(1)) {
      const index = line.indexOf(":");

      if (index > 0) {
        const name = line.slice(0, index).trim().toLowerCase();
        const value = line.slice(index + 1).trim();

        if (name === "set-cookie") {
          cookies.push(value);
        } else if (!["connection", "content-length", "transfer-encoding"].includes(name)) {
          headers[name] = value;
        }
      }
    }

    if (cookies.length > 0) {
      headers["set-cookie"] = cookies;
    }

    return {
      body,
      headers,
      statusCode: statusMatch ? Number.parseInt(statusMatch[1] ?? "200", 10) : 200
    };
  };

  return {
    async fetchHttp({ containerId, internalPort, path }) {
      const url = `http://localhost:${internalPort}${path}`;
      const result = await runContainerCommand(containerId, [
        "curl",
        "--globoff",
        "--path-as-is",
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
        "timeout",
        "2",
        "bash",
        "-c",
        portCheckScript,
        "sandpilot-port-check",
        String(internalPort)
      ]);

      return result.exitCode === 0;
    },
    async readListeningPorts(containerId) {
      const result = await runContainerCommand(containerId, [
        "timeout",
        "5",
        "bash",
        "-c",
        listeningPortsScript
      ]);

      return result.stdout.toString("utf8");
    }
  };
};
