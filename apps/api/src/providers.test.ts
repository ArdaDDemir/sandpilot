import assert from "node:assert/strict";
import { test } from "node:test";
import { createApiServer } from "./server.js";
import { createSessionToken, sessionCookieName } from "./auth/session.js";
import type { AuthUserRecord } from "./auth/types.js";
import type { ProviderAccountRecord, ProviderAccountStore } from "./providers/types.js";
import type { RunnerClient } from "./runner/client.js";

const config = {
  apiPort: 4000,
  authSecret: "test-secret-with-at-least-32-characters",
  corsOrigin: "http://localhost:3000",
  databaseUrl: "postgresql://example",
  publicApiUrl: "http://localhost:4000",
  redisUrl: "redis://localhost:6379",
  runnerPort: 4001,
  runnerUrl: "http://localhost:4001",
  sandpilotSecretsDir: ".sandpilot/test-secrets"
};

const createMemoryStores = () => {
  const now = new Date();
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
    async startConnect(userId, provider) {
      const existing = providerAccounts.find(
        (account) => account.userId === userId && account.provider === provider
      );

      if (existing) {
        existing.status = "CONNECTING";
        existing.authMode = "UNKNOWN";
        existing.updatedAt = new Date();
        return existing;
      }

      const account: ProviderAccountRecord = {
        id: `provider_${providerAccounts.length + 1}`,
        userId,
        provider,
        status: "CONNECTING",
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

  return {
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

test("connect start creates or updates the current user's provider account", async () => {
  const memory = createMemoryStores();
  const server = await createApiServer({
    config,
    providerStore: memory.providerStore,
    userStore: memory.userStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/providers/OPENCODE/connect/start",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().provider.provider, "OPENCODE");
  assert.equal(response.json().provider.status, "CONNECTING");
  assert.equal(memory.providerAccounts[0]?.userId, "user_1");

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

test("codex connect starts runner auth for the current user", async () => {
  const memory = createMemoryStores();
  const starts: Array<{ providerAccountId: string; userId: string }> = [];
  const runnerClient: RunnerClient = {
    async getHealth() {
      return { status: "ok", service: "runner" };
    },
    async startCodexAuth(request) {
      starts.push(request);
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
  assert.equal(response.json().provider.status, "CONNECTING");
  assert.equal(starts.length, 1);
  assert.equal(starts[0]?.userId, "user_1");
  assert.equal(starts[0]?.providerAccountId, memory.providerAccounts[0]?.id);

  await server.close();
});

test("codex events update provider status to connected", async () => {
  const memory = createMemoryStores();
  await memory.providerStore.startConnect("user_1", "CODEX");
  const runnerClient: RunnerClient = {
    async getHealth() {
      return { status: "ok", service: "runner" };
    },
    async streamCodexAuthEvents(_userId, onEvent) {
      onEvent({
        type: "output",
        stream: "stdout",
        line: "Open https://auth.openai.com/device and enter ABCD-EFGH",
        createdAt: new Date().toISOString()
      });
      onEvent({
        type: "status",
        status: "CONNECTED",
        message: "Codex auth completed",
        createdAt: new Date().toISOString()
      });
      return { ok: true };
    }
  };
  const server = await createApiServer({
    config,
    providerStore: memory.providerStore,
    runnerClient,
    userStore: memory.userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/providers/codex/connect/events",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.match(response.body, /event: codex-auth/);
  assert.match(response.body, /ABCD-EFGH/);
  assert.equal(memory.providerAccounts[0]?.status, "CONNECTED");

  await server.close();
});

test("codex disconnect asks runner to remove local secrets", async () => {
  const memory = createMemoryStores();
  await memory.providerStore.startConnect("user_1", "CODEX");
  await memory.providerStore.updateStatus("user_1", "CODEX", "CONNECTED");
  const disconnects: string[] = [];
  const runnerClient: RunnerClient = {
    async getHealth() {
      return { status: "ok", service: "runner" };
    },
    async disconnectCodexAuth(request) {
      disconnects.push(request.userId);
      return {
        status: "DISCONNECTED",
        message: "Codex auth files removed"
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
    url: "/providers/CODEX/disconnect",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().provider.status, "DISCONNECTED");
  assert.deepEqual(disconnects, ["user_1"]);

  await server.close();
});
