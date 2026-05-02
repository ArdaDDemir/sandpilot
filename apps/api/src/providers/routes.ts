import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  providerCatalog,
  type AiProvider,
  type ProviderAuthMode,
  type ProviderActionResponse,
  type ProvidersResponse,
  type ProviderSummary
} from "@sandpilot/shared";
import { createAuthMiddleware } from "../auth/routes.js";
import type { AuthUserStore } from "../auth/types.js";
import type { ProviderAccountRecord, ProviderAccountStore } from "./types.js";

type ProviderRouteOptions = {
  authSecret: string;
  isProduction: boolean;
  providerStore: ProviderAccountStore;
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

      return {
        provider: toProviderSummary(provider, account)
      };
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

      const account = await options.providerStore.disconnect(userId, provider);

      return {
        provider: toProviderSummary(provider, account)
      };
    }
  );
};
