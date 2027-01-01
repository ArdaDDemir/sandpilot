import type { SessionCookieOptions } from "../auth/session.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuditEventsResponse } from "@sandpilot/shared";
import { createAuthMiddleware } from "../auth/routes.js";
import type { AuthUserStore } from "../auth/types.js";
import type { WorkspaceStore } from "../workspaces/types.js";
import type { AuditEventRecord, AuditEventStore } from "./types.js";

type AuditEventRouteOptions = {
  auditEventStore: AuditEventStore;
  authSecret: string;
  sessionCookie: SessionCookieOptions;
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

const toAuditEventCard = (event: AuditEventRecord) => ({
  id: event.id,
  userId: event.userId,
  workspaceId: event.workspaceId,
  action: event.action,
  subjectType: event.subjectType,
  subjectId: event.subjectId,
  metadata: event.metadata,
  createdAt: event.createdAt.toISOString()
});

const parseLimit = (value: unknown) => {
  if (value === undefined || value === null || value === "") {
    return 50;
  }

  const limit = Number(value);

  if (!Number.isInteger(limit) || limit < 1) {
    return 50;
  }

  return Math.min(limit, 100);
};

export const registerAuditEventRoutes = async (
  server: FastifyInstance,
  options: AuditEventRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);

  server.get<{
    Params: { id: string };
    Querystring: { limit?: string };
  }>(
    "/workspaces/:id/audit-events",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<AuditEventsResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const workspace = await options.workspaceStore.findForUser(
        userId,
        request.params.id
      );

      if (!workspace) {
        reply.code(404).send({
          error: "Workspace not found"
        });
        return undefined;
      }

      const auditEvents = await options.auditEventStore.listForWorkspace(
        userId,
        workspace.id,
        parseLimit(request.query.limit)
      );

      return {
        auditEvents: auditEvents.map(toAuditEventCard)
      };
    }
  );
};
