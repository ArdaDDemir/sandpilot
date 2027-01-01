import type {
  RpcResult,
  WorkspacePreviewProxyResponse,
  WorkspacePreviewVerifyResponse
} from "@sandpilot/shared";
import { validatePreviewInternalPort } from "@sandpilot/shared";

export type PreviewFetchResult = {
  body: Buffer;
  headers: Record<string, string | string[]>;
  statusCode: number;
};

export type DockerWorkspacePreviewClient = {
  fetchHttp(input: {
    containerId: string;
    internalPort: number;
    path: string;
  }): Promise<PreviewFetchResult>;
  isContainerRunning(containerId: string): Promise<boolean>;
  isPortListening(input: {
    containerId: string;
    internalPort: number;
  }): Promise<boolean>;
};

export type WorkspacePreviewService = {
  fetchPreview(
    containerId: string,
    internalPort: number,
    path: string
  ): Promise<RpcResult<WorkspacePreviewProxyResponse>>;
  verifyPort(
    containerId: string,
    internalPort: number
  ): Promise<RpcResult<WorkspacePreviewVerifyResponse>>;
};

const invalidPortError = () => ({
  error: {
    code: "INVALID_PREVIEW_PORT" as const,
    message: "Preview port must be between 1 and 65535"
  }
});

const previewProxyError = (error: unknown) => ({
  error: {
    code: "PREVIEW_PROXY_FAILED" as const,
    message: error instanceof Error ? error.message : "Preview proxy failed"
  }
});

export const createWorkspacePreviewService = ({
  dockerClient
}: {
  dockerClient: DockerWorkspacePreviewClient;
}): WorkspacePreviewService => {
  return {
    async fetchPreview(containerId, internalPort, path) {
      const parsedPort = validatePreviewInternalPort(internalPort);

      if (!parsedPort.ok) {
        return invalidPortError();
      }

      try {
        const response = await dockerClient.fetchHttp({
          containerId,
          internalPort: parsedPort.internalPort,
          path: path.startsWith("/") ? path : `/${path}`
        });

        return {
          bodyBase64: response.body.toString("base64"),
          headers: response.headers,
          statusCode: response.statusCode
        };
      } catch (error) {
        return previewProxyError(error);
      }
    },
    async verifyPort(containerId, internalPort) {
      const parsedPort = validatePreviewInternalPort(internalPort);

      if (!parsedPort.ok) {
        return invalidPortError();
      }

      try {
        if (!(await dockerClient.isContainerRunning(containerId))) {
          return {
            internalPort: parsedPort.internalPort,
            message: "Workspace container is not running",
            status: "ERROR"
          };
        }

        if (
          !(await dockerClient.isPortListening({
            containerId,
            internalPort: parsedPort.internalPort
          }))
        ) {
          return {
            internalPort: parsedPort.internalPort,
            message: `No process is listening on port ${parsedPort.internalPort} inside the workspace`,
            status: "ERROR"
          };
        }

        return {
          internalPort: parsedPort.internalPort,
          status: "RUNNING"
        };
      } catch (error) {
        return previewProxyError(error);
      }
    }
  };
};
