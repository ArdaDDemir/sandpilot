import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { RuntimeConfig } from "@sandpilot/config";
import type {
  PreviewPortCard,
  PreviewPortResponse,
  PreviewPortsResponse
} from "@sandpilot/shared";
import { validatePreviewInternalPort } from "@sandpilot/shared";
import { recordAuditEvent } from "../audit-events/record.js";
import type { AuditEventStore } from "../audit-events/types.js";
import { createAuthMiddleware } from "../auth/routes.js";
import { getSessionCookie, verifySessionToken } from "../auth/session.js";
import type { AuthUserStore } from "../auth/types.js";
import type { RunnerClient } from "../runner/client.js";
import type { WorkspaceStore } from "../workspaces/types.js";
import type { PreviewPortRecord, PreviewPortStore } from "./types.js";

type PreviewPortRouteOptions = {
  auditEventStore?: AuditEventStore;
  authSecret: string;
  config: RuntimeConfig;
  isProduction: boolean;
  previewPortStore: PreviewPortStore;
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

const previewDomainParts = (previewBaseDomain: string | null | undefined) => {
  if (!previewBaseDomain) {
    return null;
  }

  const raw = previewBaseDomain.replace(/\/+$/, "");

  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    const parsed = new URL(raw);
    return {
      host: parsed.host,
      origin: parsed.origin
    };
  }

  return {
    host: raw,
    origin: `https://${raw}`
  };
};

const hostnameFor = (id: string, config: RuntimeConfig) => {
  const parts = previewDomainParts(config.previewBaseDomain);
  return parts ? `${id}.${parts.host}` : null;
};

const previewUrlFor = (
  previewPort: Pick<PreviewPortRecord, "hostname" | "id">,
  config: RuntimeConfig
) => {
  if (previewPort.hostname) {
    const parts = previewDomainParts(config.previewBaseDomain);
    const protocol = parts?.origin.startsWith("http://") ? "http" : "https";
    return `${protocol}://${previewPort.hostname}/`;
  }

  return `${config.publicApiUrl.replace(/\/+$/, "")}/previews/${previewPort.id}/`;
};

const toPreviewPortCard = (
  previewPort: PreviewPortRecord,
  config: RuntimeConfig
): PreviewPortCard => ({
  id: previewPort.id,
  workspaceId: previewPort.workspaceId,
  internalPort: previewPort.internalPort,
  hostname: previewPort.hostname,
  status: previewPort.status,
  previewUrl: previewUrlFor(previewPort, config),
  createdAt: previewPort.createdAt.toISOString(),
  updatedAt: previewPort.updatedAt.toISOString()
});

const parseCreateBody = (body: unknown) => {
  if (!body || typeof body !== "object") {
    return {
      ok: false as const,
      error: "Preview port must be between 1 and 65535"
    };
  }

  const parsed = validatePreviewInternalPort(
    (body as { internalPort?: unknown }).internalPort
  );

  return parsed.ok
    ? {
        ok: true as const,
        internalPort: parsed.internalPort
      }
    : {
        ok: false as const,
        error: parsed.error
      };
};

const getOwnedWorkspace = async (
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
  options: PreviewPortRouteOptions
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
    ...workspace,
    containerId: workspace.containerId
  };
};

const sendRunnerError = (
  reply: FastifyReply,
  error: { code: string; message: string }
) => {
  reply.code(error.code === "INVALID_PREVIEW_PORT" ? 400 : 502).send({
    error
  });
};

const proxyPreview = async (
  request: FastifyRequest<{ Params: { previewPortId: string; "*": string } }>,
  reply: FastifyReply,
  options: PreviewPortRouteOptions
) => {
  const userId = await verifySessionToken(
    getSessionCookie(request),
    options.authSecret
  );

  if (!userId) {
    reply.code(401).send({
      error: "Authentication required"
    });
    return;
  }

  const previewPort = await options.previewPortStore.findForUser(
    userId,
    request.params.previewPortId
  );

  if (!previewPort || !previewPort.containerId) {
    reply.code(404).send({
      error: "Preview not found"
    });
    return;
  }

  if (!options.runnerClient.proxyWorkspacePreview) {
    reply.code(502).send({
      error: {
        code: "RUNNER_UNAVAILABLE",
        message: "Runner preview proxy RPC is not configured"
      }
    });
    return;
  }

  const rawPath = request.params["*"] ? `/${request.params["*"]}` : "/";
  const path = request.url.includes("?")
    ? `${rawPath}?${request.url.split("?").slice(1).join("?")}`
    : rawPath;
  const result = await options.runnerClient.proxyWorkspacePreview({
    containerId: previewPort.containerId,
    internalPort: previewPort.internalPort,
    path
  });

  if ("error" in result) {
    sendRunnerError(reply, result.error);
    return;
  }

  for (const [name, value] of Object.entries(result.headers)) {
    reply.header(name, value);
  }

  reply.code(result.statusCode).send(Buffer.from(result.bodyBase64, "base64"));
};

export const registerPreviewPortRoutes = async (
  server: FastifyInstance,
  options: PreviewPortRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);

  server.get<{ Params: { id: string } }>(
    "/workspaces/:id/preview-ports",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<PreviewPortsResponse | undefined> => {
      const workspace = await getOwnedWorkspace(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      const previewPorts = await options.previewPortStore.listForWorkspace(
        workspace.id
      );

      return {
        previewPorts: previewPorts.map((port) =>
          toPreviewPortCard(port, options.config)
        )
      };
    }
  );

  server.post<{ Params: { id: string } }>(
    "/workspaces/:id/preview-ports",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<PreviewPortResponse | undefined> => {
      const workspace = await getOwnedWorkspace(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      const parsed = parseCreateBody(request.body);

      if (!parsed.ok) {
        reply.code(400).send({
          error: parsed.error
        });
        return undefined;
      }

      if (!options.runnerClient.verifyWorkspacePreviewPort) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner preview verify RPC is not configured"
          }
        });
        return undefined;
      }

      const verify = await options.runnerClient.verifyWorkspacePreviewPort({
        containerId: workspace.containerId,
        internalPort: parsed.internalPort
      });

      if ("error" in verify) {
        sendRunnerError(reply, verify.error);
        return undefined;
      }

      const previewPort = await options.previewPortStore.create({
        hostname: null,
        internalPort: parsed.internalPort,
        status: verify.status,
        workspaceId: workspace.id
      });
      const hostname = hostnameFor(previewPort.id, options.config);
      const updatedPreviewPort =
        hostname && previewPort.hostname !== hostname
          ? await options.previewPortStore.create({
              hostname,
              internalPort: parsed.internalPort,
              status: verify.status,
              workspaceId: workspace.id
            })
          : previewPort;
      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "workspace.preview_exposed",
        metadata: {
          internalPort: updatedPreviewPort.internalPort
        },
        subjectId: updatedPreviewPort.id,
        subjectType: "preview_port",
        userId: workspace.userId,
        workspaceId: workspace.id
      });

      return reply.code(201).send({
        previewPort: toPreviewPortCard(updatedPreviewPort, options.config)
      });
    }
  );

  server.delete<{ Params: { id: string; previewPortId: string } }>(
    "/workspaces/:id/preview-ports/:previewPortId",
    {
      preHandler: authenticate
    },
    async (request, reply) => {
      const workspace = await getOwnedWorkspace(request, reply, options);

      if (!workspace) {
        return;
      }

      const deleted = await options.previewPortStore.deleteForWorkspace(
        workspace.id,
        request.params.previewPortId
      );

      if (!deleted) {
        reply.code(404).send({
          error: "Preview port not found"
        });
        return;
      }
      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "workspace.preview_removed",
        metadata: {
          internalPort: deleted.internalPort
        },
        subjectId: deleted.id,
        subjectType: "preview_port",
        userId: workspace.userId,
        workspaceId: workspace.id
      });

      reply.code(204).send();
    }
  );

  server.get<{ Params: { previewPortId: string; "*": string } }>(
    "/previews/:previewPortId/*",
    async (request, reply) => proxyPreview(request, reply, options)
  );

  server.get<{ Params: { previewPortId: string; "*": string } }>(
    "/previews/:previewPortId",
    async (request, reply) => proxyPreview(request, reply, options)
  );
};
