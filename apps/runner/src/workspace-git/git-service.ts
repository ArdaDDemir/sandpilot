import type {
  GitChangedFile,
  RpcResult,
  WorkspaceFolder,
  WorkspaceGitBranchesResponse,
  WorkspaceGitCommandResult,
  WorkspaceGitCommitResponse,
  WorkspaceGitDiffResponse,
  WorkspaceGitPushResponse,
  WorkspaceGitStageResponse,
  WorkspaceGitStatusResponse,
  WorkspaceGitSwitchResponse,
  WorkspaceGitUnstageResponse,
  WorkspaceWorktreeAddRequest,
  WorkspaceWorktreeAddResponse,
  WorkspaceWorktreeRemoveRequest,
  WorkspaceWorktreeRemoveResponse,
  WorkspaceWorktreesResponse
} from "@sandpilot/shared";
import {
  isWorktreeName,
  parseGitBranchName,
  parseGitHubRemote,
  slugOf,
  validateGitBranchName,
  validateGitCommitMessage,
  validateOptionalGitRef,
  worktreeNameOf,
  worktreeRoot
} from "@sandpilot/shared";
import { hideGrantUrls } from "../workspace-network/workspace-network.js";
import { normalizeWorkspacePath, workspaceRoot } from "../workspace-files/file-paths.js";

/** A folder with a working tree, as an absolute path in the container. */
export type GitTarget = {
  containerId: string;
  workingDir: string;
};

export type DockerWorkspaceGitClient = {
  /** Fails with "already exists" when something else is in that place. */
  addWorktree(input: GitTarget & { branch: string; path: string }): Promise<void>;
  /** Output of `git for-each-ref` with full reference names. */
  branches(input: GitTarget): Promise<string>;
  commit(input: GitTarget & { message: string }): Promise<WorkspaceGitCommandResult>;
  currentBranch(input: GitTarget): Promise<string>;
  diff(input: GitTarget & { path?: string | null }): Promise<string>;
  push(
    input: GitTarget & {
      branch: string;
      gitAuthHeader?: string | null;
      remote: string;
    }
  ): Promise<WorkspaceGitCommandResult>;
  /** Null when there is no such remote. */
  remoteUrl(input: GitTarget & { remote: string }): Promise<string | null>;
  removeWorktree(input: GitTarget & { force: boolean; path: string }): Promise<void>;
  stage(input: GitTarget & { paths: string[] }): Promise<WorkspaceGitCommandResult>;
  status(input: GitTarget): Promise<string>;
  switchBranch(
    input: GitTarget & { branch: string; create: boolean }
  ): Promise<WorkspaceGitCommandResult>;
  unstage(input: GitTarget & { paths: string[] }): Promise<WorkspaceGitCommandResult>;
  /** Output of `git worktree list --porcelain -z`. */
  worktrees(input: GitTarget): Promise<string>;
};

export type WorkspaceGitService = {
  addWorktree(
    request: WorkspaceWorktreeAddRequest
  ): Promise<RpcResult<WorkspaceWorktreeAddResponse>>;
  branches(folder: WorkspaceFolder): Promise<RpcResult<WorkspaceGitBranchesResponse>>;
  commit(
    folder: WorkspaceFolder,
    message: string
  ): Promise<RpcResult<WorkspaceGitCommitResponse>>;
  diff(
    folder: WorkspaceFolder,
    path?: string | null
  ): Promise<RpcResult<WorkspaceGitDiffResponse>>;
  push(
    folder: WorkspaceFolder,
    remote?: string | null,
    branch?: string | null,
    gitAuthHeader?: string | null
  ): Promise<RpcResult<WorkspaceGitPushResponse>>;
  removeWorktree(
    request: WorkspaceWorktreeRemoveRequest
  ): Promise<RpcResult<WorkspaceWorktreeRemoveResponse>>;
  stage(
    folder: WorkspaceFolder,
    paths: string[]
  ): Promise<RpcResult<WorkspaceGitStageResponse>>;
  status(folder: WorkspaceFolder): Promise<RpcResult<WorkspaceGitStatusResponse>>;
  switchBranch(
    folder: WorkspaceFolder,
    branch: string,
    create: boolean
  ): Promise<RpcResult<WorkspaceGitSwitchResponse>>;
  unstage(
    folder: WorkspaceFolder,
    paths: string[]
  ): Promise<RpcResult<WorkspaceGitUnstageResponse>>;
  worktrees(containerId: string): Promise<RpcResult<WorkspaceWorktreesResponse>>;
};

const statusLabelFor = (indexStatus: string, workTreeStatus: string) => {
  const code = indexStatus === "?" ? "?" : indexStatus !== " " ? indexStatus : workTreeStatus;

  switch (code) {
    case "?":
      return "untracked";
    case "A":
      return "added";
    case "C":
      return "copied";
    case "D":
      return "deleted";
    case "M":
      return "modified";
    case "R":
      return "renamed";
    default:
      return "changed";
  }
};

/**
 * Parses `git status --porcelain=v1 -z`. NUL-separated output is the only format
 * where Git reports paths verbatim; otherwise spaces and non-ASCII characters
 * come back quoted and escaped. Renames and copies add the original path as an
 * extra field.
 */
export const parseGitStatusPorcelain = (output: string): GitChangedFile[] => {
  const fields = output.split("\0");
  const files: GitChangedFile[] = [];

  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index] ?? "";

    if (field.length < 4) {
      continue;
    }

    const indexStatus = field[0] ?? " ";
    const workTreeStatus = field[1] ?? " ";

    const isRename = /[RC]/u.test(`${indexStatus}${workTreeStatus}`);

    files.push({
      ...(isRename ? { originalPath: fields[index + 1] } : {}),
      path: field.slice(3),
      status: statusLabelFor(indexStatus, workTreeStatus),
      staged: indexStatus !== " " && indexStatus !== "?",
      unstaged: workTreeStatus !== " " || indexStatus === "?"
    });

    if (isRename) {
      index += 1;
    }
  }

  return files;
};

/** Takes full names, because a local branch can be called origin/main as well. */
export const parseGitBranchRefs = (output: string): string[] => {
  const names = output.split("\n").flatMap((line) => {
    const ref = line.trim();

    if (ref.startsWith("refs/heads/")) {
      return [ref.slice("refs/heads/".length)];
    }

    return ref.startsWith("refs/remotes/origin/") && ref !== "refs/remotes/origin/HEAD"
      ? [ref.slice("refs/remotes/origin/".length)]
      : [];
  });

  return Array.from(new Set(names));
};

export const sanitizeGitOutput = (output: string) => {
  return hideGrantUrls(output)
    .replace(/\b(https?:\/\/)([^:\s/@]+):([^@\s]+)@/giu, "$1[redacted]@")
    .replace(/authorization:\s*(basic|bearer)\s+[a-z0-9+/=_-]+/giu, "Authorization: [redacted]");
};

const gitErrorMessage = (error: unknown) => {
  const rawMessage =
    error instanceof Error ? error.message : "Workspace git operation failed";
  const message = sanitizeGitOutput(rawMessage.trim() || "Workspace git operation failed");

  if (
    /author identity unknown/iu.test(message) ||
    /unable to auto-detect email address/iu.test(message) ||
    /git user\.(name|email) is not configured/iu.test(message)
  ) {
    return "Git user.name and user.email are not configured. Configure them inside the workspace before committing.";
  }

  if (/not a git repository/iu.test(message)) {
    return "This workspace has no Git repository. Run git init or git clone in the terminal.";
  }

  if (/could not read Username/iu.test(message)) {
    return "The remote requires authentication. Connect GitHub under Accounts, or use an SSH remote with a key in the workspace.";
  }

  if (/no commit to start from/iu.test(message)) {
    return "This repository has no commit yet. Commit something in the project folder first, then give an agent its own folder.";
  }

  if (/does not appear to be a git repository/iu.test(message)) {
    return "Git remote was not found. Add or configure a remote before pushing.";
  }

  return message;
};

const gitOperationError = (error: unknown) => ({
  error: {
    code: "GIT_OPERATION_FAILED" as const,
    message: gitErrorMessage(error)
  }
});

const invalidGitInput = (message: string) => ({
  error: {
    code: "INVALID_GIT_INPUT" as const,
    message
  }
});

const normalizeGitPaths = (paths: string[]) => {
  if (!Array.isArray(paths) || paths.length === 0) {
    return invalidGitInput("At least one Git path is required");
  }

  const normalizedPaths: string[] = [];

  for (const inputPath of paths) {
    const normalizedPath = normalizeWorkspacePath(inputPath);

    if ("error" in normalizedPath) {
      return normalizedPath;
    }

    if (!normalizedPath.relativePath) {
      return {
        error: {
          code: "INVALID_FILE_PATH" as const,
          message: "File path must stay inside /workspace"
        }
      };
    }

    normalizedPaths.push(normalizedPath.relativePath);
  }

  return {
    paths: Array.from(new Set(normalizedPaths))
  };
};

/** Takes the output of `git worktree list --porcelain -z`. */
export const parseGitWorktrees = (output: string) =>
  output.split("\0\0").flatMap((record) => {
    const fields = record.split("\0");
    const valueOf = (name: string) =>
      fields.find((field) => field.startsWith(`${name} `))?.slice(name.length + 1) ?? null;
    const path = valueOf("worktree");

    // Git keeps listing a folder that was deleted without it.
    return path && valueOf("prunable") === null
      ? [{ branch: valueOf("branch")?.replace(/^refs\/heads\//, "") ?? null, path }]
      : [];
  });

const invalidWorktree = () => invalidGitInput("There is no such folder");

const maxWorktreesPerName = 9;

export const createWorkspaceGitService = ({
  dockerClient
}: {
  dockerClient: DockerWorkspaceGitClient;
}): WorkspaceGitService => {
  /** Runs in the project folder or in a worktree, and reports errors of Git. */
  const inFolder = async <Result>(
    { containerId, worktree }: WorkspaceFolder,
    run: (target: GitTarget) => Promise<RpcResult<Result>>
  ): Promise<RpcResult<Result>> => {
    if (worktree && !isWorktreeName(worktree)) {
      return invalidWorktree();
    }

    try {
      return await run({
        containerId,
        workingDir: worktree ? `${worktreeRoot}/${worktree}` : workspaceRoot
      });
    } catch (error) {
      return gitOperationError(error);
    }
  };

  const withoutSecrets = (result: WorkspaceGitCommandResult) => ({
    exitCode: result.exitCode,
    stderr: sanitizeGitOutput(result.stderr),
    stdout: sanitizeGitOutput(result.stdout)
  });

  const worktreesOf = async (target: GitTarget) =>
    parseGitWorktrees(await dockerClient.worktrees(target));

  return {
    async worktrees(containerId) {
      return inFolder({ containerId }, async (target) => {
        const folders = await worktreesOf(target);

        return {
          current: folders.find(({ path }) => path === workspaceRoot)?.branch ?? null,
          worktrees: folders.flatMap(({ branch, path }) => {
            const name = worktreeNameOf(path);

            return name ? [{ branch, name }] : [];
          })
        };
      });
    },
    async addWorktree({ branch: inputBranch, containerId, name: wantedName }) {
      const validated = validateGitBranchName(inputBranch);

      if (!validated.ok) {
        return invalidGitInput(validated.error);
      }

      if (wantedName && !isWorktreeName(wantedName)) {
        return invalidWorktree();
      }

      const { branch } = validated;

      return inFolder<WorkspaceWorktreeAddResponse>({ containerId }, async (target) => {
        const folders = await worktreesOf(target);
        const open = folders.find((folder) => folder.branch === branch);

        if (open) {
          const name = worktreeNameOf(open.path);

          return name && (!wantedName || wantedName === name)
            ? { branch, created: false, name }
            : invalidGitInput(
                open.path === workspaceRoot
                  ? `The project folder is on ${branch}. Start the agent there, or choose another branch.`
                  : `${branch} is open in another folder. Choose another branch.`
              );
        }

        const firstName = slugOf(branch) || "work";
        const names = wantedName
          ? [wantedName]
          : Array.from({ length: maxWorktreesPerName }, (_, index) =>
              index === 0 ? firstName : `${firstName}-${index + 1}`
            ).filter(
              (name) => !folders.some(({ path }) => path === `${worktreeRoot}/${name}`)
            );
        let failure: unknown = new Error(`There are too many folders for ${branch}.`);

        for (const name of names) {
          try {
            await dockerClient.addWorktree({
              ...target,
              branch,
              path: `${worktreeRoot}/${name}`
            });

            return { branch, created: true, name };
          } catch (error) {
            failure = error;

            // Something that Git does not know can be in the place of the folder.
            if (!/already exists/iu.test(error instanceof Error ? error.message : "")) {
              break;
            }
          }
        }

        throw failure;
      });
    },
    async removeWorktree({ containerId, force, worktree }) {
      if (!isWorktreeName(worktree)) {
        return invalidWorktree();
      }

      return inFolder<WorkspaceWorktreeRemoveResponse>({ containerId }, async (target) => {
        try {
          await dockerClient.removeWorktree({
            ...target,
            force,
            path: `${worktreeRoot}/${worktree}`
          });
        } catch (error) {
          if (/contains modified or untracked files/iu.test(String(error))) {
            return {
              error: {
                code: "WORKTREE_HAS_CHANGES" as const,
                message: "This folder has changes that are not committed."
              }
            };
          }

          throw error;
        }

        return { status: "REMOVED" };
      });
    },
    async branches(folder) {
      return inFolder(folder, async (target) => {
        const [refs, current, remoteUrl] = await Promise.all([
          dockerClient.branches(target),
          dockerClient.currentBranch(target),
          dockerClient.remoteUrl({ ...target, remote: "origin" })
        ]);

        return {
          branches: parseGitBranchRefs(refs),
          current: parseGitBranchName(current),
          github: remoteUrl ? parseGitHubRemote(remoteUrl) : null
        };
      });
    },
    async switchBranch(folder, inputBranch, create) {
      const validated = validateGitBranchName(inputBranch);

      if (!validated.ok) {
        return invalidGitInput(validated.error);
      }

      return inFolder(folder, async (target) => ({
        branch: validated.branch,
        ...withoutSecrets(
          await dockerClient.switchBranch({ ...target, branch: validated.branch, create })
        )
      }));
    },
    async commit(folder, inputMessage) {
      const validated = validateGitCommitMessage(inputMessage);

      if (!validated.ok) {
        return invalidGitInput(validated.error);
      }

      return inFolder(folder, async (target) =>
        withoutSecrets(await dockerClient.commit({ ...target, message: validated.message }))
      );
    },
    async diff(folder, inputPath = null) {
      const hasPath = typeof inputPath === "string" && inputPath.trim().length > 0;
      const normalizedPath = hasPath ? normalizeWorkspacePath(inputPath) : null;

      if (normalizedPath && "error" in normalizedPath) {
        return normalizedPath;
      }

      const path = normalizedPath?.relativePath ?? null;

      return inFolder(folder, async (target) => ({
        diff: await dockerClient.diff({ ...target, path }),
        path
      }));
    },
    async status(folder) {
      return inFolder(folder, async (target) => ({
        files: parseGitStatusPorcelain(await dockerClient.status(target))
      }));
    },
    async push(folder, inputRemote = null, inputBranch = null, gitAuthHeader = null) {
      const remote = validateOptionalGitRef(inputRemote, "origin");

      if (!remote.ok) {
        return invalidGitInput(remote.error);
      }

      return inFolder(folder, async (target) => {
        let branch: string | null;

        if (typeof inputBranch === "string" && inputBranch.trim().length > 0) {
          const validatedBranch = validateOptionalGitRef(inputBranch, "");

          if (!validatedBranch.ok) {
            return invalidGitInput(validatedBranch.error);
          }

          branch = validatedBranch.value;
        } else {
          branch = parseGitBranchName(await dockerClient.currentBranch(target));
        }

        if (!branch) {
          return invalidGitInput(
            "Unable to detect current Git branch. Pass a branch explicitly."
          );
        }

        return {
          branch,
          remote: remote.value,
          ...withoutSecrets(
            await dockerClient.push({
              ...target,
              branch,
              gitAuthHeader,
              remote: remote.value
            })
          )
        };
      });
    },
    async stage(folder, paths) {
      const normalizedPaths = normalizeGitPaths(paths);

      if ("error" in normalizedPaths) {
        return normalizedPaths;
      }

      return inFolder(folder, async (target) =>
        withoutSecrets(await dockerClient.stage({ ...target, paths: normalizedPaths.paths }))
      );
    },
    async unstage(folder, paths) {
      const normalizedPaths = normalizeGitPaths(paths);

      if ("error" in normalizedPaths) {
        return normalizedPaths;
      }

      return inFolder(folder, async (target) =>
        withoutSecrets(
          await dockerClient.unstage({ ...target, paths: normalizedPaths.paths })
        )
      );
    }
  };
};
