import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import type { RuntimeConfig } from "@sandpilot/config";
import type { HealthResponse } from "@sandpilot/shared";
import { registerAuditEventRoutes } from "./audit-events/routes.js";
import type { AuditEventStore } from "./audit-events/types.js";
import { registerAgentSessionRoutes } from "./agent-sessions/routes.js";
import type { AgentSessionStore } from "./agent-sessions/types.js";
import { registerOriginGuard } from "./auth/origin-guard.js";
import { registerAuthRoutes } from "./auth/routes.js";
import type { AuthUserStore } from "./auth/types.js";
import { previewDomainFor } from "./preview-ports/preview-domain.js";
import { createPreviewProxy } from "./preview-ports/preview-proxy.js";
import {
  createRunnerPreviewTunnel,
  type OpenPreviewTunnel
} from "./preview-ports/preview-tunnel.js";
import { registerPreviewPortRoutes } from "./preview-ports/routes.js";
import type { PreviewPortStore } from "./preview-ports/types.js";
import { registerProviderRoutes } from "./providers/routes.js";
import type { ProviderAccountStore } from "./providers/types.js";
import { createRunnerClient, type RunnerClient } from "./runner/client.js";
import { registerSystemRoutes } from "./system/routes.js";
import type { ApiDiagnosticChecks } from "./system/routes.js";
import { registerWorkspaceRoutes } from "./workspaces/routes.js";
import type { WorkspaceStore } from "./workspaces/types.js";
import { registerWorkspaceFileRoutes } from "./workspace-files/routes.js";
import { registerWorkspaceGitRoutes } from "./workspace-git/routes.js";

export type CreateApiServerOptions = {
  auditEventStore?: AuditEventStore;
  agentSessionStore?: AgentSessionStore;
  config: RuntimeConfig;
  diagnosticChecks?: ApiDiagnosticChecks;
  openPreviewTunnel?: OpenPreviewTunnel;
  previewPortStore?: PreviewPortStore;
  providerStore?: ProviderAccountStore;
  runnerClient?: RunnerClient;
  userStore: AuthUserStore;
  workspaceStore?: WorkspaceStore;
};

const createDefaultAuditEventStore = (): AuditEventStore => {
  return {
    async create(input) {
      return {
        id: "audit_event_store_unconfigured",
        userId: input.userId,
        workspaceId: input.workspaceId ?? null,
        action: input.action,
        subjectType: input.subjectType,
        subjectId: input.subjectId ?? null,
        metadata: input.metadata ?? null,
        createdAt: new Date()
      };
    },
    async listForWorkspace() {
      throw new Error("Audit event store is not configured");
    }
  };
};

const createDefaultProviderStore = (): ProviderAccountStore => {
  return {
    async listForUser() {
      return [];
    },
    async startConnect() {
      throw new Error("Provider store is not configured");
    },
    async disconnect() {
      throw new Error("Provider store is not configured");
    },
    async getCredential() {
      return null;
    },
    async connectWithCredential() {
      throw new Error("Provider store is not configured");
    },
    async updateStatus() {
      throw new Error("Provider store is not configured");
    }
  };
};

const createDefaultWorkspaceStore = (): WorkspaceStore => {
  return {
    async create() {
      throw new Error("Workspace store is not configured");
    },
    async delete() {
      throw new Error("Workspace store is not configured");
    },
    async findForUser() {
      throw new Error("Workspace store is not configured");
    },
    async listForUser() {
      throw new Error("Workspace store is not configured");
    },
    async markError() {
      throw new Error("Workspace store is not configured");
    },
    async recordSystemEvent() {
      throw new Error("Workspace store is not configured");
    },
    async updateAfterCreate() {
      throw new Error("Workspace store is not configured");
    },
    async updateStatus() {
      throw new Error("Workspace store is not configured");
    }
  };
};

const createDefaultAgentSessionStore = (): AgentSessionStore => {
  return {
    async create() {
      throw new Error("Agent session store is not configured");
    },
    async findActiveForWorkspace() {
      throw new Error("Agent session store is not configured");
    },
    async findForWorkspace() {
      throw new Error("Agent session store is not configured");
    },
    async listForWorkspace() {
      throw new Error("Agent session store is not configured");
    },
    async updateStatus() {
      throw new Error("Agent session store is not configured");
    }
  };
};

const createDefaultPreviewPortStore = (): PreviewPortStore => {
  return {
    async create() {
      throw new Error("Preview port store is not configured");
    },
    async deleteForWorkspace() {
      throw new Error("Preview port store is not configured");
    },
    async findForUser() {
      throw new Error("Preview port store is not configured");
    },
    async listForWorkspace() {
      throw new Error("Preview port store is not configured");
    }
  };
};

export const createApiServer = async ({
  auditEventStore = createDefaultAuditEventStore(),
  agentSessionStore = createDefaultAgentSessionStore(),
  config,
  diagnosticChecks,
  openPreviewTunnel = createRunnerPreviewTunnel(
    config.runnerUrl ?? `http://localhost:${config.runnerPort}`,
    config.runnerToken
  ),
  previewPortStore = createDefaultPreviewPortStore(),
  providerStore = createDefaultProviderStore(),
  runnerClient = createRunnerClient(
    config.runnerUrl ?? `http://localhost:${config.runnerPort}`,
    config.runnerToken
  ),
  userStore,
  workspaceStore = createDefaultWorkspaceStore()
}: CreateApiServerOptions) => {
  const previewDomain = previewDomainFor(config);
  const previewProxy = previewDomain
    ? createPreviewProxy({
        authSecret: config.authSecret,
        domain: previewDomain,
        log: {
          error(details, message) {
            server.log.error(details, message);
          }
        },
        openTunnel: openPreviewTunnel,
        previewPortStore,
        publicApiUrl: config.publicApiUrl
      })
    : null;
  const server = Fastify({
    logger: true
  });
  // Registered first, so nothing meant for the API runs for a preview.
  previewProxy?.attach(server);
  server.addHook("preClose", async () => previewProxy?.close());

  await server.register(cors, {
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"],
    origin: config.corsOrigin
  });

  await server.register(cookie);
  await server.register(websocket);
  registerOriginGuard(server, config);

  server.get("/health", async (): Promise<HealthResponse> => {
    return {
      status: "ok",
      service: "api"
    };
  });

  // Browsers drop Secure cookies on plain HTTP, so follow the public URL.
  const sessionCookie = {
    ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
    secure: config.publicApiUrl.startsWith("https://")
  };

  await registerAuthRoutes(server, {
    authSecret: config.authSecret,
    sessionCookie,
    userStore
  });

  await registerProviderRoutes(server, {
    auditEventStore,
    authSecret: config.authSecret,
    sessionCookie,
    providerStore,
    runnerClient,
    userStore
  });

  await registerSystemRoutes(server, {
    authSecret: config.authSecret,
    config,
    diagnosticChecks,
    sessionCookie,
    runnerClient,
    userStore
  });

  await registerWorkspaceRoutes(server, {
    auditEventStore,
    authSecret: config.authSecret,
    sessionCookie,
    providerStore,
    runnerClient,
    runnerToken: config.runnerToken,
    runnerUrl: config.runnerUrl,
    userStore,
    workspaceStore
  });

  await registerAuditEventRoutes(server, {
    auditEventStore,
    authSecret: config.authSecret,
    sessionCookie,
    userStore,
    workspaceStore
  });

  await registerAgentSessionRoutes(server, {
    agentSessionStore,
    authSecret: config.authSecret,
    sessionCookie,
    providerStore,
    runnerClient,
    runnerToken: config.runnerToken,
    runnerUrl: config.runnerUrl,
    userStore,
    workspaceStore
  });

  await registerWorkspaceFileRoutes(server, {
    auditEventStore,
    authSecret: config.authSecret,
    sessionCookie,
    runnerClient,
    userStore,
    workspaceStore
  });

  await registerWorkspaceGitRoutes(server, {
    auditEventStore,
    authSecret: config.authSecret,
    sessionCookie,
    providerStore,
    runnerClient,
    userStore,
    workspaceStore
  });

  await registerPreviewPortRoutes(server, {
    auditEventStore,
    authSecret: config.authSecret,
    config,
    sessionCookie,
    previewPortStore,
    runnerClient,
    userStore,
    workspaceStore
  });

  return server;
};
