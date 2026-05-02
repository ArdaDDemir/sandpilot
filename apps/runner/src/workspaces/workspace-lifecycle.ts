import type {
  WorkspaceCreateResponse,
  WorkspaceInspectResponse,
  WorkspaceLifecycleResponse,
  RpcResult
} from "@sandpilot/shared";
import type { DockerWorkspaceClient } from "./docker-client.js";
import { createWorkspaceDockerNames, validateWorkspaceId } from "./docker-names.js";

export type WorkspaceLifecycleService = {
  createWorkspaceContainer(workspaceId: string): Promise<RpcResult<WorkspaceCreateResponse>>;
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
      code: "DOCKER_OPERATION_FAILED" as const,
      message:
        error instanceof Error ? error.message : "Docker workspace operation failed"
    }
  });

  return {
    async createWorkspaceContainer(workspaceId) {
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
        const created = await dockerClient.createWorkspaceContainer({
          image,
          names,
          workspaceId
        });

        return {
          containerId: created.containerId,
          status: "RUNNING",
          volumeName: created.volumeName,
          workspaceId
        };
      } catch (error) {
        return toDockerError(error);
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
        return toDockerError(error);
      }
    }
  };
};

