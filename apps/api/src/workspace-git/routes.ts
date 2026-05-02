import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type {
  WorkspaceGitDiffResponse,
  WorkspaceGitStatusResponse
} from "@sandpilot/shared";
import { createAuthMiddleware } from "../auth/routes.js";
import type { AuthUserStore } from "../auth/types.js";
import type { RunnerClient } from "../runner/client.js";
import type { WorkspaceStore } from "../workspaces/types.js";

type WorkspaceGitRouteOptions = {
  authSecret: string;
  isProduction: boolean;
  runnerClient: RunnerClient;
  userStore: AuthUserStore;
  workspaceStore: WorkspaceStore;
};

const currentUserId = (request: FastifyRequest, reply: FastifyReply) => {
  if (!request.currentUser) {
    reply.code(401).send({
      error: "Authentication required"
    });
    return null;
  }

  return request.currentUser.id;
};

const statusForRunnerError = (code: string) => {
  if (code === "INVALID_FILE_PATH") {
    return 400;
  }

  if (code === "GIT_OPERATION_FAILED") {
    return 502;
  }

  return 502;
};

const sendRunnerError = (
  reply: FastifyReply,
  error: { code: string; message: string }
) => {
  reply.code(statusForRunnerError(error.code)).send({
    error
  });
};

const getOwnedWorkspaceContainer = async (
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
  options: WorkspaceGitRouteOptions
) => {
  const userId = currentUserId(request, reply);

  if (!userId) {
    return null;
  }

  const workspace = await options.workspaceStore.findForUser(
    userId,
    request.params.id
  );

  if (!workspace) {
    reply.code(404).send({
      error: "Workspace not found"
    });
    return null;
  }

  if (!workspace.containerId) {
    reply.code(409).send({
      error: "Workspace container has not been created"
    });
    return null;
  }

  return {
    containerId: workspace.containerId
  };
};

export const registerWorkspaceGitRoutes = async (
  server: FastifyInstance,
  options: WorkspaceGitRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);

  server.get<{ Params: { id: string } }>(
    "/workspaces/:id/git/status",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceGitStatusResponse | undefined> => {
      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.getWorkspaceGitStatus) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace git status RPC is not configured"
          }
        });
        return undefined;
      }

      const result = await options.runnerClient.getWorkspaceGitStatus({
        containerId: workspace.containerId
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );

  server.get<{ Params: { id: string }; Querystring: { path?: string } }>(
    "/workspaces/:id/git/diff",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceGitDiffResponse | undefined> => {
      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.getWorkspaceGitDiff) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace git diff RPC is not configured"
          }
        });
        return undefined;
      }

      const result = await options.runnerClient.getWorkspaceGitDiff({
        containerId: workspace.containerId,
        path: request.query.path ?? null
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );
};
