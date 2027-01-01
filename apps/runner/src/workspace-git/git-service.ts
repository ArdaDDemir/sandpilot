import type {
  GitChangedFile,
  RpcResult,
  WorkspaceGitBranchesResponse,
  WorkspaceGitCommandResult,
  WorkspaceGitCommitResponse,
  WorkspaceGitDiffResponse,
  WorkspaceGitPushResponse,
  WorkspaceGitStageResponse,
  WorkspaceGitStatusResponse,
  WorkspaceGitSwitchResponse,
  WorkspaceGitUnstageResponse
} from "@sandpilot/shared";
import {
  parseGitBranchName,
  parseGitHubRemote,
  validateGitBranchName,
  validateGitCommitMessage,
  validateOptionalGitRef
} from "@sandpilot/shared";
import { hideGrantUrls } from "../workspace-network/workspace-network.js";
import { normalizeWorkspacePath } from "../workspace-files/file-paths.js";

export type DockerWorkspaceGitClient = {
  /** Output of `git for-each-ref` with full reference names. */
  branches(input: {
    containerId: string;
  }): Promise<string>;
  commit(input: {
    containerId: string;
    message: string;
  }): Promise<WorkspaceGitCommandResult>;
  currentBranch(input: {
    containerId: string;
  }): Promise<string>;
  diff(input: {
    containerId: string;
    path?: string | null;
  }): Promise<string>;
  push(input: {
    branch: string;
    containerId: string;
    gitAuthHeader?: string | null;
    remote: string;
  }): Promise<WorkspaceGitCommandResult>;
  /** Null when there is no such remote. */
  remoteUrl(input: {
    containerId: string;
    remote: string;
  }): Promise<string | null>;
  stage(input: {
    containerId: string;
    paths: string[];
  }): Promise<WorkspaceGitCommandResult>;
  status(input: {
    containerId: string;
  }): Promise<string>;
  switchBranch(input: {
    branch: string;
    containerId: string;
    create: boolean;
  }): Promise<WorkspaceGitCommandResult>;
  unstage(input: {
    containerId: string;
    paths: string[];
  }): Promise<WorkspaceGitCommandResult>;
};

export type WorkspaceGitService = {
  branches(containerId: string): Promise<RpcResult<WorkspaceGitBranchesResponse>>;
  commit(
    containerId: string,
    message: string
  ): Promise<RpcResult<WorkspaceGitCommitResponse>>;
  diff(
    containerId: string,
    path?: string | null
  ): Promise<RpcResult<WorkspaceGitDiffResponse>>;
  push(
    containerId: string,
    remote?: string | null,
    branch?: string | null,
    gitAuthHeader?: string | null
  ): Promise<RpcResult<WorkspaceGitPushResponse>>;
  stage(
    containerId: string,
    paths: string[]
  ): Promise<RpcResult<WorkspaceGitStageResponse>>;
  status(containerId: string): Promise<RpcResult<WorkspaceGitStatusResponse>>;
  switchBranch(
    containerId: string,
    branch: string,
    create: boolean
  ): Promise<RpcResult<WorkspaceGitSwitchResponse>>;
  unstage(
    containerId: string,
    paths: string[]
  ): Promise<RpcResult<WorkspaceGitUnstageResponse>>;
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
    return "The remote requires authentication. Connect GitHub under Providers, or use an SSH remote with a key in the workspace.";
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

export const createWorkspaceGitService = ({
  dockerClient
}: {
  dockerClient: DockerWorkspaceGitClient;
}): WorkspaceGitService => {
  return {
    async branches(containerId) {
      try {
        const [refs, current, remoteUrl] = await Promise.all([
          dockerClient.branches({ containerId }),
          dockerClient.currentBranch({ containerId }),
          dockerClient.remoteUrl({ containerId, remote: "origin" })
        ]);

        return {
          branches: parseGitBranchRefs(refs),
          current: parseGitBranchName(current),
          github: remoteUrl ? parseGitHubRemote(remoteUrl) : null
        };
      } catch (error) {
        return gitOperationError(error);
      }
    },
    async switchBranch(containerId, inputBranch, create) {
      const validated = validateGitBranchName(inputBranch);

      if (!validated.ok) {
        return invalidGitInput(validated.error);
      }

      try {
        const result = await dockerClient.switchBranch({
          branch: validated.branch,
          containerId,
          create
        });

        return {
          branch: validated.branch,
          exitCode: result.exitCode,
          stderr: sanitizeGitOutput(result.stderr),
          stdout: sanitizeGitOutput(result.stdout)
        };
      } catch (error) {
        return gitOperationError(error);
      }
    },
    async commit(containerId, inputMessage) {
      const validated = validateGitCommitMessage(inputMessage);

      if (!validated.ok) {
        return invalidGitInput(validated.error);
      }

      try {
        const result = await dockerClient.commit({
          containerId,
          message: validated.message
        });

        return {
          exitCode: result.exitCode,
          stderr: sanitizeGitOutput(result.stderr),
          stdout: sanitizeGitOutput(result.stdout)
        };
      } catch (error) {
        return gitOperationError(error);
      }
    },
    async diff(containerId, inputPath = null) {
      const hasPath = typeof inputPath === "string" && inputPath.trim().length > 0;
      const normalizedPath = hasPath ? normalizeWorkspacePath(inputPath) : null;

      if (normalizedPath && "error" in normalizedPath) {
        return normalizedPath;
      }

      const path = normalizedPath?.relativePath ?? null;

      try {
        return {
          diff: await dockerClient.diff({
            containerId,
            path
          }),
          path
        };
      } catch (error) {
        return gitOperationError(error);
      }
    },
    async status(containerId) {
      try {
        return {
          files: parseGitStatusPorcelain(
            await dockerClient.status({
              containerId
            })
          )
        };
      } catch (error) {
        return gitOperationError(error);
      }
    },
    async push(
      containerId,
      inputRemote = null,
      inputBranch = null,
      gitAuthHeader = null
    ) {
      const remote = validateOptionalGitRef(inputRemote, "origin");

      if (!remote.ok) {
        return invalidGitInput(remote.error);
      }

      let branch: string;

      if (typeof inputBranch === "string" && inputBranch.trim().length > 0) {
        const validatedBranch = validateOptionalGitRef(inputBranch, "");

        if (!validatedBranch.ok || !validatedBranch.value) {
          return invalidGitInput(validatedBranch.ok ? "Git branch is required" : validatedBranch.error);
        }

        branch = validatedBranch.value;
      } else {
        try {
          const detectedBranch = parseGitBranchName(
            await dockerClient.currentBranch({
              containerId
            })
          );

          if (!detectedBranch) {
            return invalidGitInput(
              "Unable to detect current Git branch. Pass a branch explicitly."
            );
          }

          branch = detectedBranch;
        } catch (error) {
          return gitOperationError(error);
        }
      }

      try {
        const result = await dockerClient.push({
          branch,
          containerId,
          gitAuthHeader,
          remote: remote.value
        });

        return {
          branch,
          exitCode: result.exitCode,
          remote: remote.value,
          stderr: sanitizeGitOutput(result.stderr),
          stdout: sanitizeGitOutput(result.stdout)
        };
      } catch (error) {
        return gitOperationError(error);
      }
    },
    async stage(containerId, paths) {
      const normalizedPaths = normalizeGitPaths(paths);

      if ("error" in normalizedPaths) {
        return normalizedPaths;
      }

      try {
        const result = await dockerClient.stage({
          containerId,
          paths: normalizedPaths.paths
        });

        return {
          exitCode: result.exitCode,
          stderr: sanitizeGitOutput(result.stderr),
          stdout: sanitizeGitOutput(result.stdout)
        };
      } catch (error) {
        return gitOperationError(error);
      }
    },
    async unstage(containerId, paths) {
      const normalizedPaths = normalizeGitPaths(paths);

      if ("error" in normalizedPaths) {
        return normalizedPaths;
      }

      try {
        const result = await dockerClient.unstage({
          containerId,
          paths: normalizedPaths.paths
        });

        return {
          exitCode: result.exitCode,
          stderr: sanitizeGitOutput(result.stderr),
          stdout: sanitizeGitOutput(result.stdout)
        };
      } catch (error) {
        return gitOperationError(error);
      }
    }
  };
};
