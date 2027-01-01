import Docker from "dockerode";
import { PassThrough } from "node:stream";
import { githubAuthEnv } from "./github-auth-env.js";
import type { DockerWorkspaceGitClient } from "./git-service.js";

type CommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export const buildGitStageArgs = (paths: string[]) => ["add", "--", ...paths];

export const buildGitUnstageArgs = (paths: string[]) => [
  "restore",
  "--staged",
  "--",
  ...paths
];

export const buildGitCommitArgs = (message: string) => ["commit", "-m", message];

export const buildGitPushArgs = (remote: string, branch: string) => [
  "push",
  remote,
  branch
];

export const buildGitCurrentBranchArgs = () => ["branch", "--show-current"];

export const createDockerWorkspaceGitClient = (
  docker = new Docker()
): DockerWorkspaceGitClient => {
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

  const runGit = async (
    containerId: string,
    args: string[],
    env: string[] = []
  ): Promise<CommandResult> => {
    const container = docker.getContainer(containerId);
    const exec = await container.exec({
      AttachStderr: true,
      AttachStdin: false,
      AttachStdout: true,
      Cmd: ["git", "-c", "core.quotepath=false", ...args],
      Env: ["GIT_TERMINAL_PROMPT=0", ...env],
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
      stdout: Buffer.concat(stdoutChunks).toString("utf8"),
      stderr: Buffer.concat(stderrChunks).toString("utf8")
    };
  };

  const requireSuccess = (result: CommandResult, fallback: string) => {
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.trim() || fallback);
    }

    return result.stdout;
  };

  const requireSuccessResult = (result: CommandResult, fallback: string) => {
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.trim() || fallback);
    }

    return result;
  };

  const diffArgs = (path?: string | null) => {
    return path ? ["--", path] : [];
  };

  return {
    async commit({ containerId, message }) {
      await requireSuccess(
        await runGit(containerId, ["config", "--get", "user.name"]),
        "Git user.name is not configured"
      );
      await requireSuccess(
        await runGit(containerId, ["config", "--get", "user.email"]),
        "Git user.email is not configured"
      );

      return requireSuccessResult(
        await runGit(containerId, buildGitCommitArgs(message)),
        "Git commit failed"
      );
    },
    async currentBranch({ containerId }) {
      return requireSuccess(
        await runGit(containerId, buildGitCurrentBranchArgs()),
        "Git current branch detection failed"
      );
    },
    async diff({ containerId, path }) {
      const unstaged = requireSuccess(
        await runGit(containerId, ["diff", ...diffArgs(path)]),
        "Git diff failed"
      );
      const staged = requireSuccess(
        await runGit(containerId, ["diff", "--cached", ...diffArgs(path)]),
        "Git staged diff failed"
      );

      return [unstaged, staged].filter(Boolean).join("\n");
    },
    async push({ branch, containerId, gitAuthHeader, remote }) {
      return requireSuccessResult(
        await runGit(
          containerId,
          buildGitPushArgs(remote, branch),
          githubAuthEnv(gitAuthHeader)
        ),
        "Git push failed"
      );
    },
    async stage({ containerId, paths }) {
      return requireSuccessResult(
        await runGit(containerId, buildGitStageArgs(paths)),
        "Git stage failed"
      );
    },
    async status({ containerId }) {
      return requireSuccess(
        await runGit(containerId, [
          "status",
          "--porcelain=v1",
          "-z",
          "--untracked-files=all"
        ]),
        "Git status failed"
      );
    },
    async unstage({ containerId, paths }) {
      return requireSuccessResult(
        await runGit(containerId, buildGitUnstageArgs(paths)),
        "Git unstage failed"
      );
    }
  };
};
