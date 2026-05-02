import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  providerCatalog,
  type AiProvider,
  type CodexAuthEvent,
  type ProviderAuthMode,
  type ProviderActionResponse,
  type ProvidersResponse,
  type ProviderSummary
} from "@sandpilot/shared";
import { createAuthMiddleware } from "../auth/routes.js";
import type { AuthUserStore } from "../auth/types.js";
import type { ProviderAccountRecord, ProviderAccountStore } from "./types.js";
import type { RunnerClient } from "../runner/client.js";

type ProviderRouteOptions = {
  authSecret: string;
  isProduction: boolean;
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
      return "SSH_KEY";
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

      const account = await options.providerStore.startConnect(
        userId,
        provider,
        authModeForProvider(provider)
      );

      if (provider === "CODEX") {
        if (!options.runnerClient.startCodexAuth) {
          await options.providerStore.updateStatus(userId, provider, "ERROR");
          sendRunnerError(reply, {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner Codex auth RPC is not configured"
          });
          return undefined;
        }

        const runnerResponse = await options.runnerClient.startCodexAuth({
          providerAccountId: account.id,
          userId
        });

        if ("error" in runnerResponse) {
          await options.providerStore.updateStatus(userId, provider, "ERROR");
          sendRunnerError(reply, runnerResponse.error);
          return undefined;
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

      reply.raw.writeHead(200, {
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "Content-Type": "text/event-stream"
      });

      const abortController = new AbortController();
      request.raw.on("close", () => abortController.abort());

      const pendingStatusUpdates: Array<Promise<ProviderAccountRecord>> = [];
      const writeEvent = (event: CodexAuthEvent) => {
        if (event.type === "status") {
          if (event.status === "CONNECTED") {
            pendingStatusUpdates.push(
              options.providerStore.updateStatus(userId, "CODEX", "CONNECTED")
            );
          }

          if (
            event.status === "ERROR" ||
            event.status === "TIMEOUT" ||
            event.status === "CANCELLED"
          ) {
            pendingStatusUpdates.push(
              options.providerStore.updateStatus(userId, "CODEX", "ERROR")
            );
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

      return {
        provider: toProviderSummary(provider, account)
      };
    }
  );
};
