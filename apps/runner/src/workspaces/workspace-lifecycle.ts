import type {
  WorkspaceCreateResponse,
  WorkspaceDeleteResponse,
  WorkspaceInspectResponse,
  WorkspaceLifecycleResponse,
  RpcResult
} from "@sandpilot/shared";
import { validateAllowedHosts, validateWorkspaceRepoUrl } from "@sandpilot/shared";
import type { DockerWorkspaceClient } from "./docker-client.js";
import { createWorkspaceDockerNames, validateWorkspaceId } from "./docker-names.js";

export type WorkspaceLifecycleService = {
  createWorkspaceContainer(
    workspaceId: string,
    userId: string,
    repoUrl?: string | null,
    gitAuthHeader?: string | null,
    allowedHosts?: string[] | null
  ): Promise<RpcResult<WorkspaceCreateResponse>>;
  deleteWorkspace(
    workspaceId: string,
    volumeName: string | null | undefined,
    removeVolume: boolean
  ): Promise<RpcResult<WorkspaceDeleteResponse>>;
  inspectWorkspaceContainer(
    containerId: string
  ): Promise<RpcResult<WorkspaceInspectResponse>>;
  startWorkspaceContainer(
    containerId: string
  ): Promise<RpcResult<WorkspaceLifecycleResponse>>;
  stopWorkspaceContainer(
    containerId: string
  ): Promise<RpcResult<WorkspaceLifecycleResponse>>;
};

export const createWorkspaceLifecycleService = ({
  dockerClient,
  image
}: {
  dockerClient: DockerWorkspaceClient;
  image: string;
}): WorkspaceLifecycleService => {
  const toDockerError = (error: unknown) => ({
    error: {
      code:
        (error as { statusCode?: number }).statusCode === 404
          ? ("DOCKER_CONTAINER_NOT_FOUND" as const)
          : ("DOCKER_OPERATION_FAILED" as const),
      message:
        (error as { statusCode?: number }).statusCode === 404
          ? "Workspace container was not found"
          : error instanceof Error
            ? error.message
            : "Docker workspace operation failed"
    }
  });
  const toDeleteError = (error: unknown) => ({
    error: {
      code: "WORKSPACE_DELETE_FAILED" as const,
      message:
        error instanceof Error ? error.message : "Workspace cleanup failed"
    }
  });

  return {
    async createWorkspaceContainer(
      workspaceId,
      userId,
      repoUrl,
      gitAuthHeader,
      allowedHosts
    ) {
      const validation = validateWorkspaceId(workspaceId);

      if (!validation.ok) {
        return {
          error: {
            code: "INVALID_WORKSPACE_ID",
            message: validation.message
          }
        };
      }

      const parsedRepoUrl = repoUrl ? validateWorkspaceRepoUrl(repoUrl) : null;

      if (parsedRepoUrl && !parsedRepoUrl.ok) {
        return {
          error: {
            code: "INVALID_REPO_URL",
            message: parsedRepoUrl.error
          }
        };
      }

      const parsedHosts = allowedHosts ? validateAllowedHosts(allowedHosts) : null;

      if (parsedHosts && !parsedHosts.ok) {
        return {
          error: {
            code: "INVALID_ALLOWED_HOSTS",
            message: parsedHosts.error
          }
        };
      }

      try {
        const names = createWorkspaceDockerNames(workspaceId);
        const created = await dockerClient.createWorkspaceContainer({
          allowedHosts: parsedHosts?.allowedHosts ?? null,
          image,
          names,
          workspaceId
        });
        let defaultBranch: string | null = null;

        if (parsedRepoUrl?.ok) {
          const isWorkspaceEmpty = await dockerClient.isWorkspaceEmpty(
            created.containerId
          );

          if (!isWorkspaceEmpty) {
            try {
              await dockerClient.deleteWorkspace({
                containerName: names.containerName,
                removeVolume: true,
                volumeName: created.volumeName
              });
            } catch {
              // Preserve the primary create error; diagnostics can still clean up later.
            }
            return {
              error: {
                code: "WORKSPACE_NOT_EMPTY",
                message: "/workspace is not empty"
              }
            };
          }

          try {
            await dockerClient.cloneRepository({
              containerId: created.containerId,
              gitAuthHeader,
              repoUrl: parsedRepoUrl.repoUrl
            });
          } catch (error) {
            try {
              await dockerClient.deleteWorkspace({
                containerName: names.containerName,
                removeVolume: true,
                volumeName: created.volumeName
              });
            } catch {
              // Preserve the clone failure so the user sees the actionable Git error.
            }
            return {
              error: {
                code: "GIT_CLONE_FAILED",
                message:
                  error instanceof Error
                    ? `Repository clone failed: ${error.message}`
                    : "Repository clone failed"
              }
            };
          }

          defaultBranch = await dockerClient.detectCurrentBranch(
            created.containerId
          );
        }

        return {
          containerId: created.containerId,
          defaultBranch,
          status: "RUNNING",
          volumeName: created.volumeName,
          workspaceId
        };
      } catch (error) {
        return toDockerError(error);
      }
    },
    async deleteWorkspace(workspaceId, volumeName, removeVolume) {
      const validation = validateWorkspaceId(workspaceId);

      if (!validation.ok) {
        return {
          error: {
            code: "INVALID_WORKSPACE_ID",
            message: validation.message
          }
        };
      }

      try {
        const names = createWorkspaceDockerNames(workspaceId);
        return await dockerClient.deleteWorkspace({
          containerName: names.containerName,
          removeVolume,
          volumeName: volumeName ?? names.volumeName
        });
      } catch (error) {
        return toDeleteError(error);
      }
    },
    async inspectWorkspaceContainer(containerId) {
      try {
        const status = await dockerClient.inspectContainer(containerId);
        return {
          containerId,
          status
        };
      } catch (error) {
        return toDockerError(error);
      }
    },
    async startWorkspaceContainer(containerId) {
      try {
        await dockerClient.startContainer(containerId);
        return {
          status: "RUNNING"
        };
      } catch (error) {
        if ((error as { statusCode?: number }).statusCode === 304) {
          return {
            status: "RUNNING"
          };
        }

        return toDockerError(error);
      }
    },
    async stopWorkspaceContainer(containerId) {
      try {
        await dockerClient.stopContainer(containerId);
        return {
          status: "STOPPED"
        };
      } catch (error) {
        if ((error as { statusCode?: number }).statusCode === 304) {
          return {
            status: "STOPPED"
          };
        }

        return toDockerError(error);
      }
    }
  };
};
