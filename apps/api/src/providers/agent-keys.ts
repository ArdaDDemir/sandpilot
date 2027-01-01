import {
  agentModelProviders,
  type AgentCredential,
  type AgentModelProvider,
  type AgentProvider
} from "@sandpilot/shared";
import { decryptProviderCredential, encryptProviderCredential } from "./credentials.js";
import type { ProviderAccountStore } from "./types.js";

type KeyCheck = { headers: (apiKey: string) => Record<string, string>; url: string };

const bearer = (apiKey: string) => ({ Authorization: `Bearer ${apiKey}` });

// Each request only reads, costs nothing, and is refused when the key is wrong.
const keyChecks: Record<AgentModelProvider, KeyCheck> = {
  anthropic: {
    headers: (apiKey) => ({
      "anthropic-version": "2023-06-01",
      "x-api-key": apiKey
    }),
    url: "https://api.anthropic.com/v1/models"
  },
  google: {
    headers: (apiKey) => ({ "x-goog-api-key": apiKey }),
    url: "https://generativelanguage.googleapis.com/v1beta/models"
  },
  openai: { headers: bearer, url: "https://api.openai.com/v1/models" },
  opencode: { headers: bearer, url: "https://opencode.ai/zen/v1/models" },
  openrouter: { headers: bearer, url: "https://openrouter.ai/api/v1/key" }
};

export type AgentKeyVerification =
  | { ok: true }
  | {
      code: "API_KEY_INVALID" | "MODEL_PROVIDER_UNREACHABLE";
      message: string;
      ok: false;
    };

export const modelProviderName = (id: AgentModelProvider) =>
  agentModelProviders.find((item) => item.id === id)?.name ?? id;

export const parseModelProvider = (
  provider: AgentProvider,
  value: unknown
): AgentModelProvider | null => {
  switch (provider) {
    case "CLAUDE":
      return "anthropic";
    case "CODEX":
      return "openai";
    case "OPENCODE":
      return agentModelProviders.find((item) => item.id === value)?.id ?? null;
  }
};

export const verifyAgentKey = async (
  { apiKey, modelProvider }: AgentCredential,
  fetchImpl: typeof fetch = fetch
): Promise<AgentKeyVerification> => {
  const name = modelProviderName(modelProvider);

  // Anthropic does not allow other software to collect subscription tokens.
  if (apiKey.startsWith("sk-ant-oat")) {
    return {
      code: "API_KEY_INVALID",
      message:
        "This is a Claude subscription token, which Sandpilot does not store. Add the account as a subscription and sign in inside the workspace instead.",
      ok: false
    };
  }

  if (!/^[\x21-\x7e]{16,512}$/.test(apiKey)) {
    return {
      code: "API_KEY_INVALID",
      message: `Enter a complete ${name} API key.`,
      ok: false
    };
  }

  const check = keyChecks[modelProvider];

  try {
    const response = await fetchImpl(check.url, {
      headers: check.headers(apiKey),
      redirect: "error",
      signal: AbortSignal.timeout(15_000)
    });

    if (response.ok) {
      return { ok: true };
    }

    // Google answers 400 for a key that does not exist.
    if ([400, 401, 403].includes(response.status)) {
      return {
        code: "API_KEY_INVALID",
        message: `${name} rejected this API key. Check that it is complete and active.`,
        ok: false
      };
    }

    return {
      code: "MODEL_PROVIDER_UNREACHABLE",
      message: `${name} could not check the key (HTTP ${response.status}). Try again later.`,
      ok: false
    };
  } catch {
    return {
      code: "MODEL_PROVIDER_UNREACHABLE",
      message: `${name} could not be reached from the API service.`,
      ok: false
    };
  }
};

export const encryptAgentCredential = (credential: AgentCredential, authSecret: string) =>
  encryptProviderCredential(JSON.stringify(credential), authSecret);

/** Returns null without a stored key, and "unreadable" after AUTH_SECRET changed. */
export const agentCredentialFor = async (
  options: { authSecret: string; providerStore: ProviderAccountStore },
  userId: string,
  accountId: string
): Promise<AgentCredential | "unreadable" | null> => {
  const stored = await options.providerStore.getCredential(userId, accountId);

  if (!stored || stored.storageMode !== "DB_ENCRYPTED") {
    return null;
  }

  try {
    return JSON.parse(
      decryptProviderCredential(stored.encryptedBlob, options.authSecret)
    ) as AgentCredential;
  } catch {
    return "unreadable";
  }
};
