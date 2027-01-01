import type { SessionCookieOptions } from "../auth/session.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type {
  WorkspaceFileReadResponse,
  WorkspaceFilesListResponse,
  WorkspaceFileWriteResponse
} from "@sandpilot/shared";
import { createAuthMiddleware } from "../auth/routes.js";
import { recordAuditEvent } from "../audit-events/record.js";
import type { AuditEventStore } from "../audit-events/types.js";
import type { AuthUserStore } from "../auth/types.js";
import type { RunnerClient } from "../runner/client.js";
import type { WorkspaceStore } from "../workspaces/types.js";

type WorkspaceFileRouteOptions = {
  auditEventStore?: AuditEventStore;
  authSecret: string;
  sessionCookie: SessionCookieOptions;
  runnerClient: RunnerClient;
  userStore: AuthUserStore;
  workspaceStore: WorkspaceStore;
};

// A 1 MiB file can grow several times over once it is JSON-escaped. The runner
// still enforces the real file size limit.
const maxFileWriteBodyBytes = 8 * 1_048_576;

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

  if (code === "FILE_TOO_LARGE") {
    return 413;
  }

  if (code === "BINARY_FILE_NOT_SUPPORTED") {
    return 415;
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
  options: WorkspaceFileRouteOptions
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
    containerId: workspace.containerId,
    userId,
    workspaceId: workspace.id
  };
};

const parseWriteBody = (
  body: unknown
): { ok: true; value: { content: string; path: string } } | {
  ok: false;
  error: string;
} => {
  if (!body || typeof body !== "object") {
    return {
      ok: false,
      error: "File path and content are required"
    };
  }

  const input = body as { content?: unknown; path?: unknown };

  if (typeof input.path !== "string" || input.path.trim().length === 0) {
    return {
      ok: false,
      error: "File path is required"
    };
  }

  if (typeof input.content !== "string") {
    return {
      ok: false,
      error: "File content must be a string"
    };
  }

  return {
    ok: true,
    value: {
      content: input.content,
      path: input.path
    }
  };
};

export const registerWorkspaceFileRoutes = async (
  server: FastifyInstance,
  options: WorkspaceFileRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);

  server.get<{ Params: { id: string }; Querystring: { path?: string } }>(
    "/workspaces/:id/files",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceFilesListResponse | undefined> => {
      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.listWorkspaceFiles) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace file list RPC is not configured"
          }
        });
        return undefined;
      }

      const result = await options.runnerClient.listWorkspaceFiles({
        containerId: workspace.containerId,
        path: request.query.path ?? ""
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );

  server.get<{ Params: { id: string }; Querystring: { path?: string } }>(
    "/workspaces/:id/files/read",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceFileReadResponse | undefined> => {
      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!request.query.path) {
        reply.code(400).send({
          error: "File path is required"
        });
        return undefined;
      }

      if (!options.runnerClient.readWorkspaceFile) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace file read RPC is not configured"
          }
        });
        return undefined;
      }

      const result = await options.runnerClient.readWorkspaceFile({
        containerId: workspace.containerId,
        path: request.query.path
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );

  server.put<{ Params: { id: string } }>(
    "/workspaces/:id/files/write",
    {
      bodyLimit: maxFileWriteBodyBytes,
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceFileWriteResponse | undefined> => {
      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      const parsed = parseWriteBody(request.body);

      if (!parsed.ok) {
        reply.code(400).send({
          error: parsed.error
        });
        return undefined;
      }

      if (!options.runnerClient.writeWorkspaceFile) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace file write RPC is not configured"
          }
        });
        return undefined;
      }

      const result = await options.runnerClient.writeWorkspaceFile({
        containerId: workspace.containerId,
        content: parsed.value.content,
        path: parsed.value.path
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      await options.workspaceStore.recordSystemEvent(
        workspace.workspaceId,
        `File saved: ${result.path}`
      );
      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "workspace.file_saved",
        metadata: {
          path: result.path,
          size: result.size
        },
        subjectId: result.path,
        subjectType: "workspace_file",
        userId: workspace.userId,
        workspaceId: workspace.workspaceId
      });

      return result;
    }
  );
};
