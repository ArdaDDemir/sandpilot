import type { SessionCookieOptions } from "../auth/session.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { RuntimeConfig } from "@sandpilot/config";
import type {
  ListeningPortsResponse,
  PreviewPortCard,
  PreviewPortResponse,
  PreviewPortsResponse
} from "@sandpilot/shared";
import { validatePreviewInternalPort } from "@sandpilot/shared";
import { recordAuditEvent } from "../audit-events/record.js";
import type { AuditEventStore } from "../audit-events/types.js";
import { createAuthMiddleware } from "../auth/routes.js";
import { readSession, sessionCookieName } from "../auth/session.js";
import type { AuthUserStore } from "../auth/types.js";
import type { RunnerClient } from "../runner/client.js";
import type { WorkspaceStore } from "../workspaces/types.js";
import {
  createPreviewToken,
  previewDomainFor,
  previewOriginFor,
  previewSessionPath
} from "./preview-domain.js";
import type { PreviewPortRecord, PreviewPortStore } from "./types.js";

type PreviewPortRouteOptions = {
  auditEventStore?: AuditEventStore;
  authSecret: string;
  config: RuntimeConfig;
  sessionCookie: SessionCookieOptions;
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

const hostnameFor = (previewPortId: string, config: RuntimeConfig) => {
  const domain = previewDomainFor(config);
  return domain ? `${previewPortId}.${domain.host}` : null;
};

const previewUrlsFor = (previewPortId: string, config: RuntimeConfig) => {
  const api = config.publicApiUrl.replace(/\/+$/, "");
  const domain = previewDomainFor(config);

  if (domain) {
    return {
      openUrl: `${api}/preview-sessions/${previewPortId}`,
      previewUrl: `${previewOriginFor(domain, previewPortId)}/`
    };
  }

  const url = `${api}/previews/${previewPortId}/`;

  return { openUrl: url, previewUrl: url };
};

const toPreviewPortCard = (
  previewPort: PreviewPortRecord,
  config: RuntimeConfig
): PreviewPortCard => ({
  id: previewPort.id,
  workspaceId: previewPort.workspaceId,
  internalPort: previewPort.internalPort,
  hostname: hostnameFor(previewPort.id, config),
  status: previewPort.status,
  ...previewUrlsFor(previewPort.id, config),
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

// Previews share the API origin, so workspace code must not control headers that
// act on the whole origin.
const blockedPreviewHeaders = new Set([
  "clear-site-data",
  "service-worker-allowed",
  "strict-transport-security"
]);

const isSessionCookie = (cookie: string) =>
  cookie.split("=")[0]?.trim() === sessionCookieName;

/**
 * Browsers only send Sec-Fetch-Site, which the origin guard relies on, to HTTPS and
 * loopback addresses.
 */
export const sendsFetchMetadata = (publicApiUrl: string) => {
  const { hostname, protocol } = new URL(publicApiUrl);

  return (
    protocol === "https:" ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    /^127\.\d+\.\d+\.\d+$/.test(hostname)
  );
};

const previewHeaders = (
  headers: Record<string, string | string[]>,
  publicApiUrl: string
) => {
  const output: Record<string, string | string[]> = {};

  for (const [name, value] of Object.entries(headers)) {
    const normalizedName = name.toLowerCase();

    if (normalizedName === "set-cookie") {
      const cookies = [value].flat().filter((item) => !isSessionCookie(item));

      if (cookies.length > 0) {
        output[normalizedName] = cookies;
      }
    } else if (!blockedPreviewHeaders.has(normalizedName)) {
      output[normalizedName] = value;
    }
  }

  if (!sendsFetchMetadata(publicApiUrl)) {
    // Gives the page an opaque origin, so it cannot read the API with the session.
    output["content-security-policy"] = [
      output["content-security-policy"] ?? [],
      "sandbox allow-downloads allow-forms allow-modals allow-popups allow-scripts"
    ].flat();
  }

  return output;
};

const proxyPreview = async (
  request: FastifyRequest<{ Params: { previewPortId: string; "*": string } }>,
  reply: FastifyReply,
  options: PreviewPortRouteOptions
) => {
  const session = await readSession(request, options);

  if (!session) {
    reply.code(401).send({
      error: "Authentication required"
    });
    return;
  }

  const previewPort = await options.previewPortStore.findForUser(
    session.userId,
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

  // The raw URL keeps percent-encoding that the router has already decoded.
  const path = request.url.replace(/^\/previews\/[^/?]+/, "");
  const result = await options.runnerClient.proxyWorkspacePreview({
    containerId: previewPort.containerId,
    internalPort: previewPort.internalPort,
    path
  });

  if ("error" in result) {
    sendRunnerError(reply, result.error);
    return;
  }

  reply.headers(previewHeaders(result.headers, options.config.publicApiUrl));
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

  server.get<{ Params: { id: string } }>(
    "/workspaces/:id/listening-ports",
    {
      logLevel: "warn",
      preHandler: authenticate
    },
    async (request, reply): Promise<ListeningPortsResponse | undefined> => {
      const workspace = await getOwnedWorkspace(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      const result = await options.runnerClient.listWorkspacePorts?.({
        containerId: workspace.containerId
      });

      if (!result || "error" in result) {
        sendRunnerError(
          reply,
          result?.error ?? {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner listening ports RPC is not configured"
          }
        );
        return undefined;
      }

      return result;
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
      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "workspace.preview_exposed",
        metadata: {
          internalPort: previewPort.internalPort
        },
        subjectId: previewPort.id,
        subjectType: "preview_port",
        userId: workspace.userId,
        workspaceId: workspace.id
      });

      return reply.code(201).send({
        previewPort: toPreviewPortCard(previewPort, options.config)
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

  // Previews have their own hostnames, where the browser does not send the API session.
  server.get<{ Params: { previewPortId: string } }>(
    "/preview-sessions/:previewPortId",
    {
      preHandler: authenticate
    },
    async (request, reply) => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return;
      }

      const sessionId = request.currentSessionId;
      const domain = previewDomainFor(options.config);
      const previewPort = await options.previewPortStore.findForUser(
        userId,
        request.params.previewPortId
      );

      if (!domain || !previewPort || !sessionId) {
        reply.code(404).send({
          error: "Preview not found"
        });
        return;
      }

      const token = await createPreviewToken(
        { previewPortId: previewPort.id, sessionId, userId },
        "open",
        options.authSecret
      );

      return reply
        .header("cache-control", "no-store")
        .header("referrer-policy", "no-referrer")
        .redirect(
          `${previewOriginFor(domain, previewPort.id)}${previewSessionPath}?token=${token}`
        );
    }
  );

  for (const path of ["/previews/:previewPortId", "/previews/:previewPortId/*"]) {
    server.get<{ Params: { previewPortId: string; "*": string } }>(
      path,
      async (request, reply) => {
        // Workspace pages are safer on their own hostname than on the one of the API.
        if (previewDomainFor(options.config)) {
          return reply.redirect(
            `/preview-sessions/${encodeURIComponent(request.params.previewPortId)}`
          );
        }

        return proxyPreview(request, reply, options);
      }
    );
  }
};
