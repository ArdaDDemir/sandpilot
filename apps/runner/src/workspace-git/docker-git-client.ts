import Docker from "dockerode";
import { PassThrough } from "node:stream";
import type { WithGitHubAccess } from "../workspace-network/workspace-network.js";
import type { DockerWorkspaceGitClient, GitTarget } from "./git-service.js";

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

export const buildGitSwitchArgs = (branch: string, create: boolean) => [
  "switch",
  ...(create ? ["--create"] : []),
  branch
];

export const buildGitCurrentBranchArgs = () => ["branch", "--show-current"];

/** Runs in the project folder. Takes the branch and the new folder from the environment. */
export const addWorktreeScript = [
  "set -eu",
  "git rev-parse --verify --quiet HEAD > /dev/null || { echo 'no commit to start from' >&2; exit 1; }",
  // The folders are inside the project, and must not appear among its changes.
  'exclude="$(git rev-parse --git-path info/exclude)"',
  'mkdir -p "$(dirname "$exclude")" "$(dirname "$SANDPILOT_WORKTREE")"',
  'grep -qxF "/.sandpilot/" "$exclude" 2> /dev/null || printf "\\n/.sandpilot/\\n" >> "$exclude"',
  "git worktree prune",
  'if git show-ref --verify --quiet "refs/heads/$SANDPILOT_BRANCH"; then',
  '  git worktree add "$SANDPILOT_WORKTREE" "$SANDPILOT_BRANCH"',
  'elif git show-ref --verify --quiet "refs/remotes/origin/$SANDPILOT_BRANCH"; then',
  '  git worktree add --track -b "$SANDPILOT_BRANCH" "$SANDPILOT_WORKTREE" "origin/$SANDPILOT_BRANCH"',
  "else",
  '  git worktree add -b "$SANDPILOT_BRANCH" "$SANDPILOT_WORKTREE"',
  "fi",
  // Git leaves out ignored files such as .env. Claude Code reads the same list.
  "if [ -f .worktreeinclude ]; then",
  "  git ls-files -z --others --ignored --exclude-from=.worktreeinclude |",
  "    { git check-ignore -z --stdin || true; } |",
  '    xargs -0 -r cp --parents --no-dereference --target-directory="$SANDPILOT_WORKTREE" -- || true',
  "fi"
].join("\n");

export const removeWorktreeScript = [
  "set -eu",
  "git worktree prune",
  '[ -e "$SANDPILOT_WORKTREE" ] || exit 0',
  'git worktree remove "$@" -- "$SANDPILOT_WORKTREE"'
].join("\n");

export const createDockerWorkspaceGitClient = (
  withGitHubAccess: WithGitHubAccess,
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

  const runCommand = async (
    { containerId, workingDir }: GitTarget,
    command: string[],
    env: string[] = []
  ): Promise<CommandResult> => {
    const container = docker.getContainer(containerId);
    const exec = await container.exec({
      AttachStderr: true,
      AttachStdin: false,
      AttachStdout: true,
      Cmd: command,
      Env: ["GIT_TERMINAL_PROMPT=0", ...env],
      Tty: false,
      User: "agent",
      WorkingDir: workingDir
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

  const runGit = (target: GitTarget, args: string[], env?: string[]) =>
    runCommand(target, ["git", "-c", "core.quotepath=false", ...args], env);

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

  /** Git leaves new files out of a diff until they are staged. */
  const untrackedDiff = async (target: GitTarget, path: string) => {
    const untracked = requireSuccess(
      await runGit(target, [
        "ls-files",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        `:(literal)${path}`
      ]),
      "Git diff failed"
    );

    if (untracked !== `${path}\0`) {
      return "";
    }

    const result = await runGit(target, [
      "diff",
      "--no-index",
      "--",
      "/dev/null",
      path
    ]);

    // With --no-index, 1 means that the files differ.
    return result.exitCode === 1 ? result.stdout : requireSuccess(result, "Git diff failed");
  };

  return {
    async addWorktree({ branch, path, ...target }) {
      requireSuccess(
        await runCommand(target, ["sh", "-c", addWorktreeScript], [
          `SANDPILOT_BRANCH=${branch}`,
          `SANDPILOT_WORKTREE=${path}`
        ]),
        "Git worktree add failed"
      );
    },
    async removeWorktree({ force, path, ...target }) {
      requireSuccess(
        await runCommand(
          target,
          ["sh", "-c", removeWorktreeScript, "sandpilot-git", ...(force ? ["--force"] : [])],
          [`SANDPILOT_WORKTREE=${path}`]
        ),
        "Git worktree remove failed"
      );
    },
    async worktrees(target) {
      return requireSuccess(
        await runGit(target, ["worktree", "list", "--porcelain", "-z"]),
        "Git worktree list failed"
      );
    },
    async branches(target) {
      return requireSuccess(
        await runGit(target, [
          "for-each-ref",
          "--count=500",
          "--sort=-committerdate",
          "--format=%(refname)",
          "refs/heads",
          "refs/remotes/origin"
        ]),
        "Git branch list failed"
      );
    },
    async remoteUrl({ remote, ...target }) {
      const result = await runGit(target, ["remote", "get-url", remote]);

      return result.exitCode === 0 ? result.stdout.trim() : null;
    },
    async switchBranch({ branch, create, ...target }) {
      return requireSuccessResult(
        await runGit(target, buildGitSwitchArgs(branch, create)),
        "Git switch failed"
      );
    },
    async commit({ message, ...target }) {
      await requireSuccess(
        await runGit(target, ["config", "--get", "user.name"]),
        "Git user.name is not configured"
      );
      await requireSuccess(
        await runGit(target, ["config", "--get", "user.email"]),
        "Git user.email is not configured"
      );

      return requireSuccessResult(
        await runGit(target, buildGitCommitArgs(message)),
        "Git commit failed"
      );
    },
    async currentBranch(target) {
      return requireSuccess(
        await runGit(target, buildGitCurrentBranchArgs()),
        "Git current branch detection failed"
      );
    },
    async diff({ path, ...target }) {
      const unstaged = requireSuccess(
        await runGit(target, ["diff", ...diffArgs(path)]),
        "Git diff failed"
      );
      const staged = requireSuccess(
        await runGit(target, ["diff", "--cached", ...diffArgs(path)]),
        "Git staged diff failed"
      );

      if (!unstaged && !staged && path) {
        return untrackedDiff(target, path);
      }

      return [unstaged, staged].filter(Boolean).join("\n");
    },
    async push({ branch, gitAuthHeader, remote, ...target }) {
      const url = await runGit(target, ["remote", "get-url", "--push", remote]);

      return requireSuccessResult(
        await withGitHubAccess(
          {
            authHeader: gitAuthHeader,
            containerId: target.containerId,
            remoteUrl: url.exitCode === 0 ? url.stdout.trim() : null,
            write: true
          },
          (env) => runGit(target, buildGitPushArgs(remote, branch), env)
        ),
        "Git push failed"
      );
    },
    async stage({ paths, ...target }) {
      return requireSuccessResult(
        await runGit(target, buildGitStageArgs(paths)),
        "Git stage failed"
      );
    },
    async status(target) {
      return requireSuccess(
        await runGit(target, [
          "status",
          "--porcelain=v1",
          "-z",
          "--untracked-files=all"
        ]),
        "Git status failed"
      );
    },
    async unstage({ paths, ...target }) {
      return requireSuccessResult(
        await runGit(target, buildGitUnstageArgs(paths)),
        "Git unstage failed"
      );
    }
  };
};
