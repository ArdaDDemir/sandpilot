import assert from "node:assert/strict";
import { test } from "node:test";
import { createApiServer } from "./server.js";
import type {
  AuditEventRecord,
  AuditEventStore,
  CreateAuditEventInput
} from "./audit-events/types.js";
import { createSessionToken, sessionCookieName } from "./auth/session.js";
import type { AuthUserRecord } from "./auth/types.js";
import { encryptProviderCredential } from "./providers/credentials.js";
import { githubAuthHeaderFor } from "./providers/github-auth-header.js";
import type { ProviderAccountRecord, ProviderAccountStore } from "./providers/types.js";
import type { RunnerClient } from "./runner/client.js";

const config = {
  apiPort: 4000,
  authSecret: "test-secret-with-at-least-32-characters",
  corsOrigin: "http://localhost:3000",
  databaseUrl: "postgresql://example",
  publicApiUrl: "http://localhost:4000",
  runnerPort: 4001,
  runnerUrl: "http://localhost:4001",
  sandpilotSecretsDir: ".sandpilot/test-secrets",
  workspaceImage: "sandpilot-workspace:test"
};

const createMemoryStores = () => {
  const now = new Date();
  const auditEvents: CreateAuditEventInput[] = [];
  const users: AuthUserRecord[] = [
    {
      id: "user_1",
      email: "admin@sandpilot.local",
      name: "Admin",
      passwordHash: "hash",
      createdAt: now,
      updatedAt: now
    },
    {
      id: "user_2",
      email: "second@sandpilot.local",
      name: "Second",
      passwordHash: "hash",
      createdAt: now,
      updatedAt: now
    }
  ];
  const providerAccounts: ProviderAccountRecord[] = [];
  const credentialDeletes: string[] = [];

  const providerStore: ProviderAccountStore = {
    async listForUser(userId) {
      return providerAccounts.filter((account) => account.userId === userId);
    },
    async startConnect(userId, provider, authMode) {
      const existing = providerAccounts.find(
        (account) => account.userId === userId && account.provider === provider
      );

      if (existing) {
        existing.status = "CONNECTING";
        existing.authMode = authMode;
        existing.updatedAt = new Date();
        return existing;
      }

      const account: ProviderAccountRecord = {
        id: `provider_${providerAccounts.length + 1}`,
        userId,
        provider,
        status: "CONNECTING",
        authMode,
        displayName: null,
        lastVerifiedAt: null,
        hasCredential: false,
        createdAt: new Date(),
        updatedAt: new Date()
      };
      providerAccounts.push(account);
      return account;
    },
    async disconnect(userId, provider) {
      const existing = providerAccounts.find(
        (account) => account.userId === userId && account.provider === provider
      );

      if (existing) {
        if (existing.hasCredential) {
          credentialDeletes.push(existing.id);
        }
        existing.status = "DISCONNECTED";
        existing.hasCredential = false;
        existing.updatedAt = new Date();
        return existing;
      }

      const account: ProviderAccountRecord = {
        id: `provider_${providerAccounts.length + 1}`,
        userId,
        provider,
        status: "DISCONNECTED",
        authMode: "UNKNOWN",
        displayName: null,
        lastVerifiedAt: null,
        hasCredential: false,
        createdAt: new Date(),
        updatedAt: new Date()
      };
      providerAccounts.push(account);
      return account;
    },
    async connectWithCredential(userId, provider, authMode, credential) {
      const existing = providerAccounts.find(
        (account) => account.userId === userId && account.provider === provider
      );

      if (existing) {
        existing.status = "CONNECTED";
        existing.authMode = authMode;
        existing.displayName = credential.displayName;
        existing.hasCredential = true;
        existing.lastVerifiedAt = new Date();
        existing.updatedAt = new Date();
        return existing;
      }

      const account: ProviderAccountRecord = {
        id: `provider_${providerAccounts.length + 1}`,
        userId,
        provider,
        status: "CONNECTED",
        authMode,
        displayName: credential.displayName,
        lastVerifiedAt: new Date(),
        hasCredential: true,
        createdAt: new Date(),
        updatedAt: new Date()
      };
      providerAccounts.push(account);
      return account;
    },
    async updateStatus(userId, provider, status) {
      const existing = providerAccounts.find(
        (account) => account.userId === userId && account.provider === provider
      );

      if (!existing) {
        throw new Error("Provider account not found");
      }

      existing.status = status;
      existing.updatedAt = new Date();
      return existing;
    }
  };
  const auditEventStore: AuditEventStore = {
    async create(input): Promise<AuditEventRecord> {
      auditEvents.push(input);

      return {
        id: `audit_${auditEvents.length}`,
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
      throw new Error("not used");
    }
  };

  return {
    auditEventStore,
    auditEvents,
    credentialDeletes,
    providerAccounts,
    providerStore,
    userStore: {
      async createUser(): Promise<AuthUserRecord> {
        throw new Error("createUser is not used in provider tests");
      },
      async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
        return users.find((user) => user.email === email) ?? null;
      },
      async findUserById(id: string): Promise<AuthUserRecord | null> {
        return users.find((user) => user.id === id) ?? null;
      }
    }
  };
};

const authCookieFor = async (userId: string) => {
  const token = await createSessionToken(userId, config.authSecret);
  return `${sessionCookieName}=${token}`;
};

test("providers endpoints require authentication", async () => {
  const memory = createMemoryStores();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    providerStore: memory.providerStore,
    userStore: memory.userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/providers"
  });

  assert.equal(response.statusCode, 401);
  assert.equal(response.json().error, "Authentication required");

  const connectResponse = await server.inject({
    method: "POST",
    url: "/providers/codex/connect/start"
  });

  assert.equal(connectResponse.statusCode, 401);
  assert.equal(connectResponse.json().error, "Authentication required");

  const disconnectResponse = await server.inject({
    method: "POST",
    url: "/providers/codex/disconnect"
  });

  assert.equal(disconnectResponse.statusCode, 401);
  assert.equal(disconnectResponse.json().error, "Authentication required");

  await server.close();
});

test("providers list returns all provider cards with user-specific statuses", async () => {
  const memory = createMemoryStores();
  memory.providerAccounts.push({
    id: "provider_1",
    userId: "user_1",
    provider: "CODEX",
    status: "CONNECTED",
    authMode: "DEVICE_AUTH",
    displayName: "Local Codex",
    lastVerifiedAt: null,
    hasCredential: true,
    createdAt: new Date(),
    updatedAt: new Date()
  });
  memory.providerAccounts.push({
    id: "provider_2",
    userId: "user_2",
    provider: "CODEX",
    status: "ERROR",
    authMode: "DEVICE_AUTH",
    displayName: "Other user",
    lastVerifiedAt: null,
    hasCredential: false,
    createdAt: new Date(),
    updatedAt: new Date()
  });

  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    providerStore: memory.providerStore,
    userStore: memory.userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/providers",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(
    response.json().providers.map((provider: { provider: string }) => provider.provider),
    ["CODEX", "CLAUDE", "OPENCODE", "GITHUB"]
  );
  assert.equal(response.json().providers[0].status, "CONNECTED");
  assert.equal(response.json().providers[1].status, "DISCONNECTED");

  await server.close();
});

test("providers list reconciles a completed Codex auth job", async () => {
  const memory = createMemoryStores();
  memory.providerAccounts.push({
    id: "provider_1",
    userId: "user_1",
    provider: "CODEX",
    status: "CONNECTING",
    authMode: "DEVICE_AUTH",
    displayName: null,
    lastVerifiedAt: null,
    hasCredential: false,
    createdAt: new Date(),
    updatedAt: new Date()
  });
  const runnerClient: RunnerClient = {
    async getHealth() {
      throw new Error("getHealth is not used");
    },
    async getCodexAuthStatus() {
      return {
        status: "CONNECTED",
        message: "Codex auth file exists"
      };
    }
  };
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    providerStore: memory.providerStore,
    runnerClient,
    userStore: memory.userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/providers",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().providers[0].status, "CONNECTED");
  assert.equal(memory.providerAccounts[0]?.status, "CONNECTED");

  await server.close();
});

test("providers list clears stale connecting state for placeholder providers", async () => {
  const memory = createMemoryStores();
  memory.providerAccounts.push({
    id: "provider_1",
    userId: "user_1",
    provider: "GITHUB",
    status: "CONNECTING",
    authMode: "SSH_KEY",
    displayName: null,
    lastVerifiedAt: null,
    hasCredential: false,
    createdAt: new Date(),
    updatedAt: new Date()
  });
  const server = await createApiServer({
    config,
    providerStore: memory.providerStore,
    userStore: memory.userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/providers",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  const github = response
    .json()
    .providers.find((provider: { provider: string }) => provider.provider === "GITHUB");
  assert.equal(github.status, "DISCONNECTED");
  assert.equal(memory.providerAccounts[0]?.status, "DISCONNECTED");

  await server.close();
});

test("connect start creates or updates the current user's provider account", async () => {
  const memory = createMemoryStores();
  const runnerClient: RunnerClient = {
    async getHealth() {
      return {
        codexCli: {
          available: true
        },
        secretsDir: "C:/sandpilot-test-secrets",
        service: "runner",
        status: "ok",
        version: "test"
      };
    },
    async startCodexAuth() {
      return {
        status: "PENDING",
        message: "Codex auth started"
      };
    }
  };
  const server = await createApiServer({
    config,
    providerStore: memory.providerStore,
    runnerClient,
    userStore: memory.userStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/providers/codex/connect/start",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().provider.provider, "CODEX");
  assert.equal(response.json().provider.status, "CONNECTING");
  assert.equal(response.json().provider.authMode, "DEVICE_AUTH");
  assert.equal(memory.providerAccounts[0]?.userId, "user_1");

  await server.close();
});

test("connect start sets the provider-specific auth mode", async () => {
  const memory = createMemoryStores();
  const runnerClient: RunnerClient = {
    async getHealth() {
      return {
        codexCli: {
          available: true
        },
        secretsDir: "C:/sandpilot-test-secrets",
        service: "runner",
        status: "ok",
        version: "test"
      };
    },
    async startCodexAuth() {
      return {
        status: "PENDING",
        message: "Codex auth started"
      };
    }
  };
  const server = await createApiServer({
    config,
    providerStore: memory.providerStore,
    runnerClient,
    userStore: memory.userStore
  });

  const cases = [["codex", "DEVICE_AUTH"]] as const;

  for (const [provider, authMode] of cases) {
    const response = await server.inject({
      method: "POST",
      url: `/providers/${provider}/connect/start`,
      headers: {
        cookie: await authCookieFor("user_1")
      }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().provider.authMode, authMode);
  }

  await server.close();
});

test("codex connect marks provider connected when runner imports existing local auth", async () => {
  const memory = createMemoryStores();
  const runnerClient: RunnerClient = {
    async getHealth() {
      return {
        codexCli: {
          available: true
        },
        secretsDir: "C:/sandpilot-test-secrets",
        service: "runner",
        status: "ok",
        version: "test"
      };
    },
    async startCodexAuth() {
      return {
        status: "CONNECTED",
        message: "Imported existing local Codex login"
      };
    }
  };
  const server = await createApiServer({
    config,
    providerStore: memory.providerStore,
    runnerClient,
    userStore: memory.userStore
  });

  const response = await server.inject({
    headers: {
      cookie: await authCookieFor("user_1")
    },
    method: "POST",
    url: "/providers/codex/connect/start"
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().provider.status, "CONNECTED");
  assert.equal(memory.providerAccounts[0]?.status, "CONNECTED");

  await server.close();
});

const connectAgent = async (provider: string, body: unknown, status = 200) => {
  const memory = createMemoryStores();
  const requests: Array<{ headers: Headers; url: string }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    requests.push({ headers: new Headers(init?.headers), url });
    return new Response("{}", { status });
  }) as typeof fetch;
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    providerStore: memory.providerStore,
    userStore: memory.userStore
  });

  try {
    const response = await server.inject({
      body: body as object,
      headers: { cookie: await authCookieFor("user_1") },
      method: "POST",
      url: `/providers/${provider}/connect/start`
    });

    return { memory, requests, response };
  } finally {
    globalThis.fetch = originalFetch;
    await server.close();
  }
};

test("agent keys are verified, stored, and never returned or logged", async () => {
  const claude = await connectAgent("claude", { token: " test-key-0123456789 " });

  assert.equal(claude.response.statusCode, 200);
  assert.equal(claude.response.json().provider.status, "CONNECTED");
  assert.equal(claude.requests[0]?.url, "https://api.anthropic.com/v1/models");
  assert.equal(claude.requests[0]?.headers.get("x-api-key"), "test-key-0123456789");
  assert.equal(claude.response.body.includes("test-key"), false);
  assert.equal(JSON.stringify(claude.memory.auditEvents).includes("test-key"), false);

  const opencode = await connectAgent("opencode", {
    modelProvider: "openrouter",
    token: "test-key-0123456789"
  });

  assert.equal(opencode.response.json().provider.displayName, "OpenRouter");
  assert.equal(opencode.requests[0]?.url, "https://openrouter.ai/api/v1/key");
});

test("agent keys that cannot be used are refused without storing anything", async () => {
  const attempts = [
    await connectAgent("claude", { token: "test-key-0123456789" }, 401),
    await connectAgent("claude", { token: "test-key-0123456789" }, 500),
    await connectAgent("claude", {}),
    await connectAgent("claude", { token: "test-key-0123456789\nx: y" }),
    await connectAgent("claude", { token: "sk-ant-oat01-subscription-token" }),
    await connectAgent("opencode", { modelProvider: "other", token: "test-key-0123456789" })
  ];

  assert.deepEqual(
    attempts.map(({ memory, requests, response }) => [
      response.statusCode,
      response.json().error.code,
      requests.length,
      memory.providerAccounts.length
    ]),
    [
      [400, "API_KEY_INVALID", 1, 0],
      [400, "MODEL_PROVIDER_UNREACHABLE", 1, 0],
      [400, "API_KEY_INVALID", 0, 0],
      [400, "API_KEY_INVALID", 0, 0],
      [400, "API_KEY_INVALID", 0, 0],
      [400, "MODEL_PROVIDER_INVALID", 0, 0]
    ]
  );
});

test("github connect verifies and stores a token-backed credential", async () => {
  const memory = createMemoryStores();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        login: "sandpilot-user",
        name: "Sandpilot User"
      }),
      {
        headers: {
          "content-type": "application/json"
        },
        status: 200
      }
    )) as typeof fetch;
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    providerStore: memory.providerStore,
    userStore: memory.userStore
  });

  try {
    const response = await server.inject({
      body: {
        token: "github_pat_test_token_1234567890"
      },
      headers: {
        cookie: await authCookieFor("user_1")
      },
      method: "POST",
      url: "/providers/github/connect/start"
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().provider.provider, "GITHUB");
    assert.equal(response.json().provider.status, "CONNECTED");
    assert.equal(response.json().provider.authMode, "API_KEY");
    assert.equal(response.json().provider.displayName, "sandpilot-user");
    assert.equal(response.json().provider.hasCredential, true);
    assert.equal(memory.providerAccounts[0]?.hasCredential, true);
    assert.deepEqual(memory.auditEvents, [
      {
        userId: "user_1",
        workspaceId: null,
        action: "provider.connected",
        subjectType: "provider",
        subjectId: "GITHUB",
        metadata: {
          authMode: "API_KEY",
          provider: "GITHUB"
        }
      }
    ]);
    assert.equal(JSON.stringify(memory.auditEvents).includes("github_pat_test_token"), false);
  } finally {
    globalThis.fetch = originalFetch;
    await server.close();
  }
});

test("github connect rejects invalid tokens without creating credentials", async () => {
  const memory = createMemoryStores();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ message: "Bad credentials" }), {
      status: 401
    })) as typeof fetch;
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    providerStore: memory.providerStore,
    userStore: memory.userStore
  });

  try {
    const response = await server.inject({
      body: {
        token: "github_pat_test_token_1234567890"
      },
      headers: {
        cookie: await authCookieFor("user_1")
      },
      method: "POST",
      url: "/providers/github/connect/start"
    });

    assert.equal(response.statusCode, 400);
    assert.equal(response.json().error.code, "GITHUB_TOKEN_INVALID");
    assert.equal(memory.providerAccounts.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await server.close();
  }
});

test("codex connect returns a friendly typed error when the runner cannot find Codex CLI", async () => {
  const memory = createMemoryStores();
  const runnerClient: RunnerClient = {
    async getHealth() {
      return {
        codexCli: {
          available: false
        },
        secretsDir: "C:/sandpilot-test-secrets",
        service: "runner",
        status: "ok",
        version: "test"
      };
    },
    async startCodexAuth() {
      return {
        error: {
          code: "CODEX_CLI_NOT_FOUND",
          message: "Codex CLI is not installed or not available to the runner."
        }
      };
    }
  };
  const server = await createApiServer({
    config,
    providerStore: memory.providerStore,
    runnerClient,
    userStore: memory.userStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/providers/codex/connect/start",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 502);
  assert.deepEqual(response.json(), {
    error: {
      code: "CODEX_CLI_NOT_FOUND",
      message: "Codex CLI is not installed or not available to the runner."
    }
  });
  assert.equal(memory.providerAccounts.length, 0);

  await server.close();
});

test("codex connect returns RUNNER_UNREACHABLE and does not change provider state when runner health fails", async () => {
  const memory = createMemoryStores();
  const runnerClient: RunnerClient = {
    async getHealth() {
      return {
        error: {
          code: "RUNNER_UNAVAILABLE",
          message: "connect ECONNREFUSED 127.0.0.1:4001"
        }
      };
    },
    async startCodexAuth() {
      throw new Error("startCodexAuth should not be called");
    }
  };
  const server = await createApiServer({
    config,
    providerStore: memory.providerStore,
    runnerClient,
    userStore: memory.userStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/providers/codex/connect/start",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 502);
  assert.deepEqual(response.json(), {
    error: {
      code: "RUNNER_UNREACHABLE",
      message:
        "Sandpilot runner is not reachable. Make sure the runner service is running and RUNNER_URL is correct."
    }
  });
  assert.equal(memory.providerAccounts.length, 0);

  await server.close();
});

test("disconnect sets status to disconnected and removes an existing credential", async () => {
  const memory = createMemoryStores();
  memory.providerAccounts.push({
    id: "provider_1",
    userId: "user_1",
    provider: "GITHUB",
    status: "CONNECTED",
    authMode: "API_KEY",
    displayName: "GitHub",
    lastVerifiedAt: null,
    hasCredential: true,
    createdAt: new Date(),
    updatedAt: new Date()
  });

  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    providerStore: memory.providerStore,
    userStore: memory.userStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/providers/GITHUB/disconnect",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().provider.status, "DISCONNECTED");
  assert.deepEqual(memory.credentialDeletes, ["provider_1"]);
  assert.deepEqual(memory.auditEvents, [
    {
      userId: "user_1",
      workspaceId: null,
      action: "provider.disconnected",
      subjectType: "provider",
      subjectId: "GITHUB",
      metadata: {
        provider: "GITHUB"
      }
    }
  ]);

  await server.close();
});

test("provider actions reject unsupported providers", async () => {
  const memory = createMemoryStores();
  const server = await createApiServer({
    config,
    providerStore: memory.providerStore,
    userStore: memory.userStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/providers/NOTREAL/connect/start",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, "Unsupported provider");

  await server.close();
});

test("codex auth events can be read by the dashboard origin", async () => {
  // No provider account exists, so storing the status fails. The stream must still end.
  const stores = createMemoryStores();
  const server = await createApiServer({
    config,
    providerStore: stores.providerStore,
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async streamCodexAuthEvents(_userId, onEvent, signal) {
        // Long enough to notice a stream that is aborted while the browser listens.
        await new Promise((resolve) => setTimeout(resolve, 50));
        assert.equal(signal?.aborted, false);
        onEvent({
          createdAt: new Date().toISOString(),
          message: "connected",
          status: "CONNECTED",
          type: "status"
        });
        return { ok: true };
      }
    } as RunnerClient,
    userStore: stores.userStore
  });
  await server.listen({ port: 0 });
  const address = server.server.address();

  if (!address || typeof address === "string") {
    throw new Error("Expected API server address");
  }

  const response = await fetch(
    `http://127.0.0.1:${address.port}/providers/codex/connect/events`,
    {
      headers: {
        cookie: `${sessionCookieName}=${await createSessionToken("user_1", config.authSecret)}`,
        origin: config.corsOrigin
      },
      signal: AbortSignal.timeout(3000)
    }
  );

  assert.equal(response.headers.get("content-type"), "text/event-stream");
  assert.equal(response.headers.get("access-control-allow-origin"), config.corsOrigin);
  assert.equal(response.headers.get("access-control-allow-credentials"), "true");
  assert.match(await response.text(), /"status":"CONNECTED"/);

  await server.close();
});

test("a stored GitHub token from another AUTH_SECRET counts as not connected", async () => {
  const encryptedBlob = encryptProviderCredential("token", "first-secret");
  const headerWith = (authSecret: string) =>
    githubAuthHeaderFor(
      {
        authSecret,
        providerStore: {
          async getCredential() {
            return { encryptedBlob, storageMode: "DB_ENCRYPTED" };
          }
        } as unknown as ProviderAccountStore
      },
      "user_1"
    );

  assert.match((await headerWith("first-secret")) ?? "", /^Authorization: Basic /);
  assert.equal(await headerWith("second-secret"), null);
});
