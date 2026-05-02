import type {
  GitChangedFile,
  RpcResult,
  WorkspaceGitDiffResponse,
  WorkspaceGitStatusResponse
} from "@sandpilot/shared";
import { normalizeWorkspacePath } from "../workspace-files/file-paths.js";

export type DockerWorkspaceGitClient = {
  diff(input: {
    containerId: string;
    path?: string | null;
  }): Promise<string>;
  status(input: {
    containerId: string;
  }): Promise<string>;
};

export type WorkspaceGitService = {
  diff(
    containerId: string,
    path?: string | null
  ): Promise<RpcResult<WorkspaceGitDiffResponse>>;
  status(containerId: string): Promise<RpcResult<WorkspaceGitStatusResponse>>;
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

const gitOperationError = (error: unknown) => ({
  error: {
    code: "GIT_OPERATION_FAILED" as const,
    message: error instanceof Error ? error.message : "Workspace git operation failed"
  }
});

export const createWorkspaceGitService = ({
  dockerClient
}: {
  dockerClient: DockerWorkspaceGitClient;
}): WorkspaceGitService => {
  return {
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
    }
  };
};
