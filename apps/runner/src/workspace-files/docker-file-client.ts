import Docker from "dockerode";
import { PassThrough } from "node:stream";
import type { RpcResult, WorkspaceFileEntry } from "@sandpilot/shared";
import type { DockerWorkspaceFileClient } from "./file-service.js";

type CommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

// A repository can contain links that point anywhere in the container.
const assertInsideWorkspace = String.raw`
const assertInsideWorkspace = async (target) => {
  const fs = require("node:fs/promises");
  const path = require("node:path/posix");
  for (let current = target; ; current = path.dirname(current)) {
    const real = await fs.realpath(current).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (real === null && !(await fs.lstat(current).catch(() => null))) continue;
    if (real !== "/workspace" && !real?.startsWith("/workspace/")) {
      throw new Error("The path is a link that leads outside /workspace or nowhere");
    }
    return;
  }
};
`;

const listScript = String.raw`
const fs = require("node:fs/promises");
const path = require("node:path/posix");
const target = process.argv[1];
const workspaceRoot = "/workspace";

(async () => {
  await assertInsideWorkspace(target);
  const entries = await fs.readdir(target, { withFileTypes: true });
  const output = [];

  for (const entry of entries) {
    const fullPath = path.join(target, entry.name);
    // The folders of parallel agents are opened by their own name.
    if (entry.name === ".git" || fullPath === "/workspace/.sandpilot") continue;
    // Broken symlinks cannot be followed but must not hide the rest of the folder.
    const stat = await fs.stat(fullPath).catch(() => fs.lstat(fullPath));
    const relative = path.relative(workspaceRoot, fullPath);

    output.push({
      name: entry.name,
      path: relative,
      size: stat.isDirectory() ? null : stat.size,
      type: stat.isDirectory() ? "directory" : "file"
    });
  }

  output.sort((left, right) => {
    if (left.type !== right.type) return left.type === "directory" ? -1 : 1;
    return left.name.localeCompare(right.name);
  });

  console.log(JSON.stringify({ entries: output }));
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
`;

const readScript = String.raw`
const fs = require("node:fs/promises");
const target = process.argv[1];
const maxBytes = Number(process.argv[2]);

(async () => {
  await assertInsideWorkspace(target);
  const stat = await fs.stat(target);
  if (!stat.isFile()) {
    console.log(JSON.stringify({ error: { code: "FILE_OPERATION_FAILED", message: "Path is not a file" } }));
    return;
  }
  if (stat.size > maxBytes) {
    console.log(JSON.stringify({ error: { code: "FILE_TOO_LARGE", message: "File is too large for the editor" } }));
    return;
  }
  const buffer = await fs.readFile(target);
  if (buffer.includes(0)) {
    console.log(JSON.stringify({ error: { code: "BINARY_FILE_NOT_SUPPORTED", message: "Binary files cannot be opened in the editor" } }));
    return;
  }
  const content = buffer.toString("utf8");
  if (content.includes("\uFFFD")) {
    console.log(JSON.stringify({ error: { code: "BINARY_FILE_NOT_SUPPORTED", message: "Binary files cannot be opened in the editor" } }));
    return;
  }
  console.log(JSON.stringify({ content, size: buffer.length }));
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
`;

const writeScript = String.raw`
const fs = require("node:fs/promises");
const path = require("node:path/posix");
const target = process.argv[1];
const maxBytes = Number(process.argv[2]);
const expectedBytes = Number(process.argv[3]);

// Content arrives on stdin because Linux caps a single argument at 128 KiB. The
// length is explicit so the script does not depend on the stream being closed.
const readContent = async () => {
  const chunks = [];
  let received = 0;
  if (expectedBytes === 0) return Buffer.alloc(0);
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
    received += chunk.length;
    if (received >= expectedBytes) break;
  }
  if (received !== expectedBytes) throw new Error("File content was truncated");
  return Buffer.concat(chunks);
};

(async () => {
  await assertInsideWorkspace(target);
  const buffer = await readContent();
  if (buffer.length > maxBytes) {
    console.log(JSON.stringify({ error: { code: "FILE_TOO_LARGE", message: "File is too large for the editor" } }));
    return;
  }

  if (buffer.includes(0)) {
    console.log(JSON.stringify({ error: { code: "BINARY_FILE_NOT_SUPPORTED", message: "Binary files cannot be opened in the editor" } }));
    return;
  }

  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, buffer);
  console.log(JSON.stringify({ size: buffer.length }));
  process.exitCode = 0;
  process.stdin.destroy();
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
`;

export const createDockerWorkspaceFileClient = (
  docker = new Docker()
): DockerWorkspaceFileClient => {
  const waitForExitCode = async (exec: Docker.Exec) => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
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

  const runNode = async (
    containerId: string,
    script: string,
    args: string[],
    input?: Buffer
  ): Promise<CommandResult> => {
    const container = docker.getContainer(containerId);
    const exec = await container.exec({
      AttachStderr: true,
      AttachStdin: Boolean(input),
      AttachStdout: true,
      Cmd: ["node", "-e", assertInsideWorkspace + script, "--", ...args],
      Tty: false,
      User: "agent",
      WorkingDir: "/workspace"
    });
    const stream = await exec.start({
      Detach: false,
      hijack: Boolean(input),
      stdin: Boolean(input),
      Tty: false
    });
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
    docker.modem.demuxStream(stream, stdout, stderr);

    const finished = new Promise<void>((resolve, reject) => {
      stream.on("end", resolve);
      stream.on("close", resolve);
      stream.on("error", reject);
    });

    if (input) {
      stream.write(input);
    }

    await finished;

    return {
      exitCode: await waitForExitCode(exec),
      stdout: Buffer.concat(stdoutChunks).toString("utf8"),
      stderr: Buffer.concat(stderrChunks).toString("utf8")
    };
  };

  const parseJsonResult = <T>(result: CommandResult): RpcResult<T> => {
    if (result.exitCode !== 0) {
      return {
        error: {
          code: "FILE_OPERATION_FAILED",
          message: result.stderr.trim() || "Workspace file operation failed"
        }
      };
    }

    return JSON.parse(result.stdout) as RpcResult<T>;
  };

  return {
    async listDirectory({ containerId, path }) {
      const result = await runNode(containerId, listScript, [path]);

      if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || "Unable to list workspace files");
      }

      return (JSON.parse(result.stdout) as { entries: WorkspaceFileEntry[] }).entries;
    },
    async readTextFile({ containerId, maxBytes, path }) {
      return parseJsonResult<{ content: string; size: number }>(
        await runNode(containerId, readScript, [path, String(maxBytes)])
      );
    },
    async writeTextFile({ containerId, content, maxBytes, path }) {
      const input = Buffer.from(content, "utf8");

      return parseJsonResult<{ size: number }>(
        await runNode(
          containerId,
          writeScript,
          [path, String(maxBytes), String(input.length)],
          input
        )
      );
    }
  };
};
