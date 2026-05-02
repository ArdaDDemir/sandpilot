import type {
  RpcResult,
  WorkspaceExecResponse
} from "@sandpilot/shared";
import { validateWorkspaceExecArgv } from "@sandpilot/shared";

export type DockerWorkspaceExecClient = {
  exec(input: {
    containerId: string;
    argv: string[];
  }): Promise<WorkspaceExecResponse>;
};

export type WorkspaceExecService = {
  execCommand(
    containerId: string,
    argv: string[]
  ): Promise<RpcResult<WorkspaceExecResponse>>;
};

export const createWorkspaceExecService = ({
  dockerClient
}: {
  dockerClient: DockerWorkspaceExecClient;
}): WorkspaceExecService => {
  return {
    async execCommand(containerId, argv) {
      const parsed = validateWorkspaceExecArgv(argv);

      if (!parsed.ok) {
        return {
          error: {
            code: "WORKSPACE_EXEC_NOT_ALLOWED",
            message: parsed.error
          }
        };
      }

      try {
        return await dockerClient.exec({
          argv: parsed.argv,
          containerId
        });
      } catch (error) {
        return {
          error: {
            code: "WORKSPACE_EXEC_FAILED",
            message:
              error instanceof Error
                ? error.message
                : "Workspace command execution failed"
          }
        };
      }
    }
  };
};
