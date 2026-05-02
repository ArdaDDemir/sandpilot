import type {
  RpcResult,
  WorkspaceFileEntry,
  WorkspaceFileReadResponse,
  WorkspaceFilesListResponse,
  WorkspaceFileWriteResponse
} from "@sandpilot/shared";
import { normalizeWorkspacePath } from "./file-paths.js";

export const maxEditorFileSize = 1_048_576;

export type DockerWorkspaceFileClient = {
  listDirectory(input: {
    containerId: string;
    path: string;
  }): Promise<WorkspaceFileEntry[]>;
  readTextFile(input: {
    containerId: string;
    maxBytes: number;
    path: string;
  }): Promise<RpcResult<{ content: string; size: number }>>;
  writeTextFile(input: {
    containerId: string;
    content: string;
    maxBytes: number;
    path: string;
  }): Promise<RpcResult<{ size: number }>>;
};

export type WorkspaceFileService = {
  listFiles(
    containerId: string,
    path?: string | null
  ): Promise<RpcResult<WorkspaceFilesListResponse>>;
  readFile(
    containerId: string,
    path: string
  ): Promise<RpcResult<WorkspaceFileReadResponse>>;
  writeFile(
    containerId: string,
    path: string,
    content: string
  ): Promise<RpcResult<WorkspaceFileWriteResponse>>;
};

const toFileOperationError = (error: unknown) => ({
  error: {
    code: "FILE_OPERATION_FAILED" as const,
    message:
      error instanceof Error ? error.message : "Workspace file operation failed"
  }
});

export const createWorkspaceFileService = ({
  dockerClient
}: {
  dockerClient: DockerWorkspaceFileClient;
}): WorkspaceFileService => {
  return {
    async listFiles(containerId, inputPath = "") {
      const normalizedPath = normalizeWorkspacePath(inputPath);

      if ("error" in normalizedPath) {
        return normalizedPath;
      }

      try {
        const entries = await dockerClient.listDirectory({
          containerId,
          path: normalizedPath.containerPath
        });

        return {
          entries,
          path: normalizedPath.relativePath
        };
      } catch (error) {
        return toFileOperationError(error);
      }
    },
    async readFile(containerId, inputPath) {
      const normalizedPath = normalizeWorkspacePath(inputPath);

      if ("error" in normalizedPath) {
        return normalizedPath;
      }

      try {
        const result = await dockerClient.readTextFile({
          containerId,
          maxBytes: maxEditorFileSize,
          path: normalizedPath.containerPath
        });

        if ("error" in result) {
          return result;
        }

        return {
          content: result.content,
          path: normalizedPath.relativePath,
          size: result.size
        };
      } catch (error) {
        return toFileOperationError(error);
      }
    },
    async writeFile(containerId, inputPath, content) {
      const normalizedPath = normalizeWorkspacePath(inputPath);

      if ("error" in normalizedPath) {
        return normalizedPath;
      }

      if (Buffer.byteLength(content, "utf8") > maxEditorFileSize) {
        return {
          error: {
            code: "FILE_TOO_LARGE",
            message: "File is too large for the editor"
          }
        };
      }

      if (content.includes("\0")) {
        return {
          error: {
            code: "BINARY_FILE_NOT_SUPPORTED",
            message: "Binary files cannot be opened in the editor"
          }
        };
      }

      try {
        const result = await dockerClient.writeTextFile({
          containerId,
          content,
          maxBytes: maxEditorFileSize,
          path: normalizedPath.containerPath
        });

        if ("error" in result) {
          return result;
        }

        return {
          path: normalizedPath.relativePath,
          size: result.size
        };
      } catch (error) {
        return toFileOperationError(error);
      }
    }
  };
};
