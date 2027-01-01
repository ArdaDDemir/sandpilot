import type { SessionCookieOptions } from "../auth/session.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  providerCatalog,
  type AgentProviderConnectRequest,
  type AiProvider,
  type CodexAuthEvent,
  type GitHubProviderConnectRequest,
  type ProviderAuthMode,
  type ProviderActionResponse,
  type ProvidersResponse,
  type ProviderSummary
} from "@sandpilot/shared";
import { recordAuditEvent } from "../audit-events/record.js";
import type { AuditEventStore } from "../audit-events/types.js";
import { createAuthMiddleware } from "../auth/routes.js";
import type { AuthUserStore } from "../auth/types.js";
import {
  encryptAgentCredential,
  modelProviderName,
  parseModelProvider,
  verifyAgentKey
} from "./agent-keys.js";
import { encryptProviderCredential } from "./credentials.js";
import { verifyGitHubToken } from "./github.js";
import type { ProviderAccountRecord, ProviderAccountStore } from "./types.js";
import type { RunnerClient } from "../runner/client.js";

type ProviderRouteOptions = {
  auditEventStore?: AuditEventStore;
  authSecret: string;
  sessionCookie: SessionCookieOptions;
  providerStore: ProviderAccountStore;
  runnerClient: RunnerClient;
  userStore: AuthUserStore;
};

const providers = providerCatalog.map((provider) => provider.provider);
const providerSet = new Set<string>(providers);

const parseProvider = (value: string): AiProvider | null => {
  const normalized = value.toUpperCase();

  if (!providerSet.has(normalized)) {
    return null;
  }

  return normalized as AiProvider;
};

const toProviderSummary = (
  provider: AiProvider,
  account: ProviderAccountRecord | undefined
): ProviderSummary => {
  const definition = providerCatalog.find((item) => item.provider === provider);

  return {
    provider,
    name: definition?.name ?? provider,
    description: definition?.description ?? "",
    helperText: definition?.helperText ?? "",
    status: account?.status ?? "DISCONNECTED",
    authMode: account?.authMode ?? "UNKNOWN",
    displayName: account?.displayName ?? null,
    lastVerifiedAt: account?.lastVerifiedAt?.toISOString() ?? null,
    hasCredential: account?.hasCredential ?? false
  };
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

const authModeForProvider = (provider: AiProvider): ProviderAuthMode => {
  switch (provider) {
    case "CODEX":
      return "DEVICE_AUTH";
    case "CLAUDE":
    case "OPENCODE":
      return "API_KEY";
    case "GITHUB":
      return "API_KEY";
  }
};

const runnerUnreachableError = {
  code: "RUNNER_UNREACHABLE" as const,
  message:
    "Sandpilot runner is not reachable. Make sure the runner service is running and RUNNER_URL is correct."
};

const codexCliNotFoundError = {
  code: "CODEX_CLI_NOT_FOUND" as const,
  message: "Codex CLI is not installed or not available to the runner."
};

const codexStatusToProviderStatus = (
  status: "NOT_STARTED" | "PENDING" | "CONNECTED" | "ERROR" | "TIMEOUT" | "CANCELLED"
) => {
  switch (status) {
    case "CONNECTED":
      return "CONNECTED";
    case "PENDING":
      return "CONNECTING";
    case "ERROR":
    case "TIMEOUT":
      return "ERROR";
    case "CANCELLED":
    case "NOT_STARTED":
      return "DISCONNECTED";
  }
};

export const registerProviderRoutes = async (
  server: FastifyInstance,
  options: ProviderRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);

  const sendRunnerError = (
    reply: FastifyReply,
    error: { code: string; message: string }
  ) => {
    reply.code(502).send({
      error
    });
  };

  server.get(
    "/providers",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<ProvidersResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const accounts = await options.providerStore.listForUser(userId);
      const codexAccount = accounts.find((account) => account.provider === "CODEX");

      if (
        codexAccount &&
        (codexAccount.status === "CONNECTING" || codexAccount.status === "ERROR") &&
        options.runnerClient.getCodexAuthStatus
      ) {
        const status = await options.runnerClient.getCodexAuthStatus({
          providerAccountId: codexAccount.id,
          userId
        });

        if (!("error" in status)) {
          const nextStatus = codexStatusToProviderStatus(status.status);

          if (nextStatus !== codexAccount.status) {
            const updated = await options.providerStore.updateStatus(
              userId,
              "CODEX",
              nextStatus
            );
            const index = accounts.findIndex((account) => account.id === updated.id);

            if (index >= 0) {
              accounts[index] = updated;
            }
          }
        }
      }

      for (const account of accounts) {
        if (account.provider !== "CODEX" && account.status === "CONNECTING") {
          const updated = await options.providerStore.updateStatus(
            userId,
            account.provider,
            "DISCONNECTED"
          );
          const index = accounts.findIndex((item) => item.id === updated.id);

          if (index >= 0) {
            accounts[index] = updated;
          }
        }
      }

      const accountsByProvider = new Map(
        accounts.map((account) => [account.provider, account])
      );

      return {
        providers: providerCatalog.map((provider) =>
          toProviderSummary(
            provider.provider,
            accountsByProvider.get(provider.provider)
          )
        )
      };
    }
  );

  server.post(
    "/providers/:provider/connect/start",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<ProviderActionResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const params = request.params as { provider?: string };
      const provider = parseProvider(params.provider ?? "");

      if (!provider) {
        reply.code(400).send({
          error: "Unsupported provider"
        });
        return undefined;
      }

      if (provider === "CODEX") {
        const health = await options.runnerClient.getHealth();

        if ("error" in health) {
          sendRunnerError(reply, runnerUnreachableError);
          return undefined;
        }

        if (!health.codexCli.available) {
          sendRunnerError(reply, codexCliNotFoundError);
          return undefined;
        }

        const startCodexAuth = options.runnerClient.startCodexAuth;

        if (!startCodexAuth) {
          sendRunnerError(reply, {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner Codex auth RPC is not configured"
          });
          return undefined;
        }
      }

      if (provider === "CLAUDE" || provider === "OPENCODE") {
        if (!options.providerStore.connectWithCredential) {
          reply.code(500).send({
            error: "Provider credential store is not configured"
          });
          return undefined;
        }

        const body = (request.body ?? {}) as Partial<AgentProviderConnectRequest>;
        const modelProvider = parseModelProvider(provider, body.modelProvider);

        if (!modelProvider) {
          reply.code(400).send({
            error: {
              code: "MODEL_PROVIDER_INVALID",
              message: "Choose a supported model provider."
            }
          });
          return undefined;
        }

        const credential = {
          apiKey: typeof body.token === "string" ? body.token.trim() : "",
          modelProvider
        };
        const verification = await verifyAgentKey(credential);

        if (!verification.ok) {
          reply.code(400).send({
            error: {
              code: verification.code,
              message: verification.message
            }
          });
          return undefined;
        }

        const account = await options.providerStore.connectWithCredential(
          userId,
          provider,
          authModeForProvider(provider),
          {
            displayName: modelProviderName(modelProvider),
            encryptedBlob: encryptAgentCredential(credential, options.authSecret),
            storageMode: "DB_ENCRYPTED"
          }
        );
        await recordAuditEvent(options.auditEventStore, request.log, {
          action: "provider.connected",
          metadata: {
            authMode: authModeForProvider(provider),
            modelProvider,
            provider
          },
          subjectId: provider,
          subjectType: "provider",
          userId,
          workspaceId: null
        });

        return {
          provider: toProviderSummary(provider, account)
        };
      }

      if (provider === "GITHUB") {
        if (!options.providerStore.connectWithCredential) {
          reply.code(500).send({
            error: "Provider credential store is not configured"
          });
          return undefined;
        }

        const body = (request.body ?? {}) as Partial<GitHubProviderConnectRequest>;
        const token = typeof body.token === "string" ? body.token.trim() : "";
        const verification = await verifyGitHubToken(token);

        if (!verification.ok) {
          reply.code(400).send({
            error: {
              code: verification.code,
              message: verification.message
            }
          });
          return undefined;
        }

        const account = await options.providerStore.connectWithCredential(
          userId,
          "GITHUB",
          authModeForProvider("GITHUB"),
          {
            displayName: verification.account.login,
            encryptedBlob: encryptProviderCredential(token, options.authSecret),
            storageMode: "DB_ENCRYPTED"
          }
        );
        await recordAuditEvent(options.auditEventStore, request.log, {
          action: "provider.connected",
          metadata: {
            authMode: authModeForProvider("GITHUB"),
            provider
          },
          subjectId: provider,
          subjectType: "provider",
          userId,
          workspaceId: null
        });

        return {
          provider: toProviderSummary(provider, account)
        };
      }

      const account = await options.providerStore.startConnect(
        userId,
        provider,
        authModeForProvider(provider)
      );
      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "provider.connect_started",
        metadata: {
          authMode: authModeForProvider(provider),
          provider
        },
        subjectId: provider,
        subjectType: "provider",
        userId,
        workspaceId: null
      });

      if (provider === "CODEX") {
        const runnerResponse = await options.runnerClient.startCodexAuth?.({
          providerAccountId: account.id,
          userId
        });

        if (!runnerResponse) {
          await options.providerStore.updateStatus(userId, provider, "ERROR");
          sendRunnerError(reply, {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner Codex auth RPC is not configured"
          });
          return undefined;
        }

        if ("error" in runnerResponse) {
          await options.providerStore.updateStatus(userId, provider, "ERROR");
          sendRunnerError(reply, runnerResponse.error);
          return undefined;
        }

        if (runnerResponse.status === "CONNECTED") {
          const connectedAccount = await options.providerStore.updateStatus(
            userId,
            provider,
            "CONNECTED"
          );
          await recordAuditEvent(options.auditEventStore, request.log, {
            action: "provider.connected",
            metadata: {
              authMode: authModeForProvider(provider),
              provider
            },
            subjectId: provider,
            subjectType: "provider",
            userId,
            workspaceId: null
          });

          return {
            provider: toProviderSummary(provider, connectedAccount)
          };
        }
      }

      return {
        provider: toProviderSummary(provider, account)
      };
    }
  );

  server.get(
    "/providers/codex/connect/events",
    {
      preHandler: authenticate
    },
    async (request, reply) => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return;
      }

      if (!options.runnerClient.streamCodexAuthEvents) {
        sendRunnerError(reply, {
          code: "RUNNER_UNAVAILABLE",
          message: "Runner Codex auth event stream is not configured"
        });
        return;
      }

      // Writing to the raw response skips headers set by plugins. Without the CORS
      // ones, browsers refuse the stream because the dashboard is another origin.
      reply.hijack();
      reply.raw.writeHead(200, {
        ...(reply.getHeaders() as Record<string, string | string[]>),
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "Content-Type": "text/event-stream"
      });

      const abortController = new AbortController();
      request.raw.on("close", () => abortController.abort());

      const pendingStatusUpdates: Array<Promise<unknown>> = [];
      const updateStatus = (status: "CONNECTED" | "ERROR") => {
        // Handled here: nothing awaits these promises until the stream ends.
        pendingStatusUpdates.push(
          options.providerStore
            .updateStatus(userId, "CODEX", status)
            .catch((error: unknown) => {
              request.log.error({ error }, "failed to store Codex auth status");
            })
        );
      };
      const writeEvent = (event: CodexAuthEvent) => {
        if (event.type === "status") {
          if (event.status === "CONNECTED") {
            updateStatus("CONNECTED");
          }

          if (
            event.status === "ERROR" ||
            event.status === "TIMEOUT" ||
            event.status === "CANCELLED"
          ) {
            updateStatus("ERROR");
          }
        }

        reply.raw.write("event: codex-auth\n");
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      const result = await options.runnerClient.streamCodexAuthEvents(
        userId,
        (event) => {
          writeEvent(event);
        },
        abortController.signal
      );

      if ("error" in result && !reply.raw.closed) {
        writeEvent({
          type: "status",
          status: "ERROR",
          message: result.error.message,
          createdAt: new Date().toISOString()
        });
      }

      await Promise.all(pendingStatusUpdates);

      if (!reply.raw.closed) {
        reply.raw.end();
      }
    }
  );

  server.post(
    "/providers/:provider/disconnect",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<ProviderActionResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const params = request.params as { provider?: string };
      const provider = parseProvider(params.provider ?? "");

      if (!provider) {
        reply.code(400).send({
          error: "Unsupported provider"
        });
        return undefined;
      }

      if (provider === "CODEX") {
        if (!options.runnerClient.disconnectCodexAuth) {
          sendRunnerError(reply, {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner Codex auth disconnect RPC is not configured"
          });
          return undefined;
        }

        const runnerResponse = await options.runnerClient.disconnectCodexAuth({
          userId
        });

        if ("error" in runnerResponse) {
          sendRunnerError(reply, runnerResponse.error);
          return undefined;
        }
      }

      const account = await options.providerStore.disconnect(userId, provider);
      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "provider.disconnected",
        metadata: {
          provider
        },
        subjectId: provider,
        subjectType: "provider",
        userId,
        workspaceId: null
      });

      return {
        provider: toProviderSummary(provider, account)
      };
    }
  );
};
