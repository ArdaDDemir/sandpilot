import type {
  GitChangedFile,
  RpcResult,
  WorkspaceGitCommandResult,
  WorkspaceGitCommitResponse,
  WorkspaceGitDiffResponse,
  WorkspaceGitPushResponse,
  WorkspaceGitStageResponse,
  WorkspaceGitStatusResponse,
  WorkspaceGitUnstageResponse
} from "@sandpilot/shared";
import {
  parseGitBranchName,
  validateGitCommitMessage,
  validateOptionalGitRef
} from "@sandpilot/shared";
import { normalizeWorkspacePath } from "../workspace-files/file-paths.js";

export type DockerWorkspaceGitClient = {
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
    remote: string;
  }): Promise<WorkspaceGitCommandResult>;
  stage(input: {
    containerId: string;
    paths: string[];
  }): Promise<WorkspaceGitCommandResult>;
  status(input: {
    containerId: string;
  }): Promise<string>;
  unstage(input: {
    containerId: string;
    paths: string[];
  }): Promise<WorkspaceGitCommandResult>;
};

export type WorkspaceGitService = {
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
    branch?: string | null
  ): Promise<RpcResult<WorkspaceGitPushResponse>>;
  stage(
    containerId: string,
    paths: string[]
  ): Promise<RpcResult<WorkspaceGitStageResponse>>;
  status(containerId: string): Promise<RpcResult<WorkspaceGitStatusResponse>>;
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

const parseStatusPath = (rawPath: string) => {
  const renamedPath = rawPath.match(/^(.+?) -> (.+)$/u);
  return renamedPath ? renamedPath[2] : rawPath;
};

export const parseGitStatusPorcelain = (output: string): GitChangedFile[] => {
  return output
    .split(/\r?\n/u)
    .filter((line) => line.length >= 3)
    .map((line) => {
      const indexStatus = line[0] ?? " ";
      const workTreeStatus = line[1] ?? " ";
      const path = parseStatusPath(line.slice(3).trim());

      return {
        path,
        status: statusLabelFor(indexStatus, workTreeStatus),
        staged: indexStatus !== " " && indexStatus !== "?",
        unstaged: workTreeStatus !== " " || indexStatus === "?"
      };
    });
};

export const sanitizeGitOutput = (output: string) => {
  return output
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
    async push(containerId, inputRemote = null, inputBranch = null) {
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
