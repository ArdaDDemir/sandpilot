import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  validateAllowedHosts,
  type RpcResult,
  type WorkspaceNetworkResponse
} from "@sandpilot/shared";
import { recordAuditEvent } from "../audit-events/record.js";
import type { AuditEventStore } from "../audit-events/types.js";
import { createAuthMiddleware } from "../auth/routes.js";
import type { SessionCookieOptions } from "../auth/session.js";
import type { AuthUserStore } from "../auth/types.js";
import type { RunnerClient } from "../runner/client.js";
import { sendRunnerError, sendRunnerNotConfigured } from "../runner/runner-errors.js";
import type { WorkspaceStore } from "../workspaces/types.js";

type WorkspaceNetworkRouteOptions = {
  auditEventStore?: AuditEventStore;
  authSecret: string;
  runnerClient: RunnerClient;
  sessionCookie: SessionCookieOptions;
  userStore: AuthUserStore;
  workspaceStore: WorkspaceStore;
};

const getOwnedContainer = async (
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
  { workspaceStore }: WorkspaceNetworkRouteOptions
) => {
  const userId = request.currentUser?.id;
  const workspace = userId
    ? await workspaceStore.findForUser(userId, request.params.id)
    : null;

  if (!userId || !workspace) {
    reply.code(404).send({ error: "Workspace not found" });
    return null;
  }

  if (!workspace.containerId) {
    reply.code(409).send({ error: "Workspace container has not been created" });
    return null;
  }

  return { containerId: workspace.containerId, userId, workspaceId: workspace.id };
};

const resultOr = (
  reply: FastifyReply,
  result: RpcResult<WorkspaceNetworkResponse> | undefined
) => {
  if (!result) {
    sendRunnerNotConfigured(reply, "workspace network");
    return undefined;
  }

  if ("error" in result) {
    sendRunnerError(reply, result.error);
    return undefined;
  }

  return result;
};

export const registerWorkspaceNetworkRoutes = async (
  server: FastifyInstance,
  options: WorkspaceNetworkRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);

  server.get<{ Params: { id: string } }>(
    "/workspaces/:id/network",
    { preHandler: authenticate },
    async (request, reply): Promise<WorkspaceNetworkResponse | undefined> => {
      const workspace = await getOwnedContainer(request, reply, options);

      return workspace
        ? resultOr(
            reply,
            await options.runnerClient.getWorkspaceNetwork?.({
              containerId: workspace.containerId
            })
          )
        : undefined;
    }
  );

  server.put<{ Body: { allowedHosts?: unknown } | null; Params: { id: string } }>(
    "/workspaces/:id/network",
    { preHandler: authenticate },
    async (request, reply): Promise<WorkspaceNetworkResponse | undefined> => {
      const workspace = await getOwnedContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      const parsed = validateAllowedHosts(request.body?.allowedHosts);

      if (!parsed.ok) {
        reply.code(400).send({ error: parsed.error });
        return undefined;
      }

      const result = resultOr(
        reply,
        await options.runnerClient.changeWorkspaceNetwork?.({
          allowedHosts: parsed.allowedHosts,
          containerId: workspace.containerId
        })
      );

      if (result) {
        await recordAuditEvent(options.auditEventStore, request.log, {
          action: "workspace.network_changed",
          metadata: { allowedHosts: parsed.allowedHosts.join(", ") },
          subjectId: workspace.workspaceId,
          subjectType: "workspace",
          userId: workspace.userId,
          workspaceId: workspace.workspaceId
        });
      }

      return result;
    }
  );
};
