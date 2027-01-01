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
import type { ProviderAccount } from "@sandpilot/shared";
import { agentCredentialFor } from "./providers/agent-keys.js";
import { encryptProviderCredential } from "./providers/credentials.js";
import { githubAuthHeaderFor } from "./providers/github-auth-header.js";
import type {
  ProviderAccountRecord,
  ProviderAccountStore,
  ProviderCredentialRecord
} from "./providers/types.js";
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
  const credentials = new Map<string, ProviderCredentialRecord>();

  const providerStore: ProviderAccountStore = {
    async listForUser(userId) {
      return providerAccounts.filter((account) => account.userId === userId);
    },
    async create(userId, { credential, ...changes }) {
      const id = `account_${providerAccounts.length + 1}`;
      const account: ProviderAccountRecord = {
        createdAt: new Date(),
        displayName: null,
        hasCredential: Boolean(credential),
        id,
        label: null,
        lastVerifiedAt: null,
        loginId: id,
        updatedAt: new Date(),
        userId,
        ...changes
      };
      providerAccounts.push(account);

      if (credential) {
        credentials.set(id, credential);
      }

      return account;
    },
    async update(userId, accountId, { credential, ...changes }) {
      const account = providerAccounts.find(
        ({ id, userId: owner }) => id === accountId && owner === userId
      );

      if (!account) {
        return null;
      }

      if (credential) {
        credentials.set(accountId, credential);
        account.hasCredential = true;
      }

      return Object.assign(account, changes);
    },
    async remove(userId, accountId) {
      const index = providerAccounts.findIndex(
        ({ id, userId: owner }) => id === accountId && owner === userId
      );

      if (index >= 0) {
        providerAccounts.splice(index, 1);
        credentials.delete(accountId);
      }
    },
    async getCredential(_userId, accountId) {
      return credentials.get(accountId) ?? null;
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
    credentials,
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

const key = "test-key-0123456789";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Answers for the runner, and remembers what it was asked. */
const createRunner = (overrides: Partial<RunnerClient> = {}) => {
  const calls: Array<{ name: string; request: unknown }> = [];
  const client: RunnerClient = {
    async getHealth() {
      return {
        codexCli: { available: true },
        secretsDir: "C:/sandpilot-test-secrets",
        service: "runner",
        status: "ok",
        version: "test"
      };
    },
    async startCodexAuth(request) {
      calls.push({ name: "start", request });
      return { message: "Codex auth started", status: "PENDING" };
    },
    async getCodexAuthStatus(request) {
      calls.push({ name: "status", request });
      return { message: "Codex auth is running", status: "PENDING" };
    },
    async disconnectCodexAuth(request) {
      calls.push({ name: "disconnect", request });
      return { message: "Codex disconnected", status: "DISCONNECTED" };
    },
    ...overrides
  };

  return { calls, client };
};

const startServer = async (
  runnerClient = createRunner().client,
  answer = () => json({ login: "sandpilot-user" })
) => {
  const memory = createMemoryStores();
  const requests: Array<{ headers: Headers; url: string }> = [];
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    providerStore: memory.providerStore,
    runnerClient,
    userStore: memory.userStore
  });
  const call = async (
    method: "DELETE" | "GET" | "POST" | "PUT",
    url: string,
    body?: object,
    userId = "user_1"
  ) => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (target: string, init?: RequestInit) => {
      requests.push({ headers: new Headers(init?.headers), url: target });
      return answer();
    }) as typeof fetch;

    try {
      return await server.inject({
        body,
        headers: { cookie: await authCookieFor(userId) },
        method,
        url
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  };
  const accountsOf = async (provider: string, userId?: string) =>
    (await call("GET", "/providers", undefined, userId))
      .json()
      .providers.find((item: { provider: string }) => item.provider === provider).accounts;

  return { accountsOf, call, memory, requests, server };
};

test("providers endpoints require authentication", async () => {
  const { server } = await startServer();

  for (const [method, url] of [
    ["GET", "/providers"],
    ["POST", "/providers/codex/accounts"],
    ["POST", "/providers/accounts/account_1/connect"],
    ["GET", "/providers/accounts/account_1/login/events"],
    ["PUT", "/providers/accounts/account_1"],
    ["DELETE", "/providers/accounts/account_1"]
  ] as const) {
    const response = await server.inject({ method, url });

    assert.equal(response.statusCode, 401, `${method} ${url}`);
    assert.equal(response.json().error, "Authentication required");
  }

  await server.close();
});

test("an agent can have several accounts, each with its own name and key", async () => {
  const { accountsOf, call, memory, requests, server } = await startServer();
  const created = [
    await call("POST", "/providers/claude/accounts", { token: ` ${key}-1 ` }),
    await call("POST", "/providers/claude/accounts", { token: `${key}-2` }),
    await call("POST", "/providers/claude/accounts", { label: "  Work   key ", token: `${key}-3` }),
    await call("POST", "/providers/claude/accounts", { kind: "LOGIN" }),
    await call("POST", "/providers/codex/accounts", { token: `${key}-4` }),
    await call("POST", "/providers/opencode/accounts", {
      modelProvider: "openrouter",
      token: `${key}-5`
    })
  ];

  assert.deepEqual(
    created.map(({ statusCode }) => statusCode),
    [201, 201, 201, 201, 201, 201]
  );
  assert.deepEqual(
    (await accountsOf("CLAUDE")).map(({ detail, kind, label, status }: ProviderAccount) => [
      label,
      kind,
      detail,
      status
    ]),
    [
      ["Anthropic key", "API_KEY", "Anthropic", "CONNECTED"],
      ["Anthropic key 2", "API_KEY", "Anthropic", "CONNECTED"],
      ["Work key", "API_KEY", "Anthropic", "CONNECTED"],
      ["Claude subscription", "LOGIN", null, "CONNECTED"]
    ]
  );
  assert.equal((await accountsOf("CODEX"))[0].label, "OpenAI key");
  assert.equal((await accountsOf("OPENCODE"))[0].detail, "OpenRouter");
  assert.deepEqual(
    requests.map(({ url }) => url),
    [
      "https://api.anthropic.com/v1/models",
      "https://api.anthropic.com/v1/models",
      "https://api.anthropic.com/v1/models",
      "https://api.openai.com/v1/models",
      "https://openrouter.ai/api/v1/key"
    ]
  );
  assert.equal(requests[0]?.headers.get("x-api-key"), `${key}-1`);
  assert.equal(memory.credentials.size, 5);

  const stored = await agentCredentialFor(
    { authSecret: config.authSecret, providerStore: memory.providerStore },
    "user_1",
    "account_2"
  );
  assert.deepEqual(stored, { apiKey: `${key}-2`, modelProvider: "anthropic" });

  for (const text of [
    ...created.map(({ body }) => body),
    JSON.stringify(memory.auditEvents),
    JSON.stringify([...memory.credentials])
  ]) {
    assert.equal(text.includes("test-key"), false);
  }

  await server.close();
});

test("accounts can be renamed, get a new key, and be removed one by one", async () => {
  const { accountsOf, call, memory, server } = await startServer();
  await call("POST", "/providers/claude/accounts", { token: `${key}-1` });
  await call("POST", "/providers/claude/accounts", { token: `${key}-2` });

  const renamed = await call("PUT", "/providers/accounts/account_1", { label: "Personal" });
  assert.equal(renamed.json().account.label, "Personal");

  const before = memory.credentials.get("account_1")?.encryptedBlob;
  const replaced = await call("POST", "/providers/accounts/account_1/connect", {
    token: `${key}-3`
  });
  assert.equal(replaced.json().account.label, "Personal");
  assert.notEqual(memory.credentials.get("account_1")?.encryptedBlob, before);

  for (const label of ["", "   ", "x".repeat(61), "a\u0000b", 5]) {
    const response = await call("PUT", "/providers/accounts/account_1", { label });
    assert.equal(response.statusCode, 400);
    assert.equal(response.json().error.code, "ACCOUNT_NAME_INVALID");
  }

  assert.equal((await call("DELETE", "/providers/accounts/account_1")).statusCode, 200);
  assert.deepEqual(
    (await accountsOf("CLAUDE")).map(({ id }: ProviderAccount) => id),
    ["account_2"]
  );
  assert.deepEqual([...memory.credentials.keys()], ["account_2"]);

  await server.close();
});

test("two accounts of one agent cannot have the same name", async () => {
  const { accountsOf, call, requests, server } = await startServer();
  await call("POST", "/providers/claude/accounts", { kind: "LOGIN", label: "Work" });
  await call("POST", "/providers/claude/accounts", { kind: "LOGIN" });
  const checkedKeys = requests.length;

  for (const response of [
    await call("POST", "/providers/claude/accounts", { kind: "LOGIN", label: "Work" }),
    await call("POST", "/providers/claude/accounts", { label: " work ", token: key }),
    await call("PUT", "/providers/accounts/account_2", { label: "WORK" })
  ]) {
    assert.equal(response.statusCode, 409);
    assert.equal(response.json().error.code, "ACCOUNT_NAME_TAKEN");
  }

  assert.equal(requests.length, checkedKeys);
  assert.equal((await accountsOf("CLAUDE")).length, 2);

  // Its own name in another case, and the same name for another agent, are fine.
  const own = await call("PUT", "/providers/accounts/account_1", { label: "work" });
  assert.equal(own.statusCode, 200);
  const other = await call("POST", "/providers/codex/accounts", { label: "Work", token: key });
  assert.equal(other.statusCode, 201);

  await server.close();
});

test("another user can neither see nor change an account", async () => {
  const { accountsOf, call, memory, server } = await startServer();
  await call("POST", "/providers/claude/accounts", { token: key });

  assert.deepEqual(await accountsOf("CLAUDE", "user_2"), []);

  for (const [method, url, body] of [
    ["PUT", "/providers/accounts/account_1", { label: "Mine" }],
    ["POST", "/providers/accounts/account_1/connect", { token: key }],
    ["GET", "/providers/accounts/account_1/login/events", undefined],
    ["DELETE", "/providers/accounts/account_1", undefined]
  ] as const) {
    assert.equal((await call(method, url, body, "user_2")).statusCode, 404, `${method} ${url}`);
  }

  assert.equal(memory.providerAccounts[0]?.label, "Anthropic key");
  await server.close();
});

test("agent keys that cannot be used are refused without storing anything", async () => {
  const attempt = async (provider: string, body: object, status = 200) => {
    const { call, memory, requests, server } = await startServer(undefined, () =>
      json({}, status)
    );
    const response = await call("POST", `/providers/${provider}/accounts`, body);
    await server.close();

    return [
      response.statusCode,
      response.json().error.code,
      requests.length,
      memory.providerAccounts.length
    ];
  };

  assert.deepEqual(
    [
      await attempt("claude", { token: key }, 401),
      await attempt("codex", { token: key }, 401),
      await attempt("claude", { token: key }, 500),
      await attempt("claude", {}),
      await attempt("claude", { token: `${key}\nx: y` }),
      await attempt("claude", { token: "sk-ant-oat01-subscription-token" }),
      await attempt("opencode", { modelProvider: "other", token: key }),
      await attempt("opencode", { kind: "LOGIN" }),
      await attempt("claude", { label: "x".repeat(61), token: key })
    ],
    [
      [400, "API_KEY_INVALID", 1, 0],
      [400, "API_KEY_INVALID", 1, 0],
      [400, "MODEL_PROVIDER_UNREACHABLE", 1, 0],
      [400, "API_KEY_INVALID", 0, 0],
      [400, "API_KEY_INVALID", 0, 0],
      [400, "API_KEY_INVALID", 0, 0],
      [400, "MODEL_PROVIDER_INVALID", 0, 0],
      [400, "LOGIN_NOT_SUPPORTED", 0, 0],
      [400, "ACCOUNT_NAME_INVALID", 0, 0]
    ]
  );
});

test("GitHub keeps one account, and a new token replaces the old one", async () => {
  let login = "first-user";
  const { accountsOf, call, memory, server } = await startServer(undefined, () =>
    json({ login })
  );
  const token = "github_pat_test_token_1234567890";

  assert.equal((await call("POST", "/providers/github/accounts", { token })).statusCode, 201);
  login = "second-user";
  await call("POST", "/providers/github/accounts", { token });

  assert.deepEqual(
    (await accountsOf("GITHUB")).map(({ detail, label }: ProviderAccount) => [label, detail]),
    [["second-user", "second-user"]]
  );
  assert.deepEqual(memory.auditEvents[0], {
    action: "provider.connected",
    metadata: { accountId: "account_1", authMode: "API_KEY", provider: "GITHUB" },
    subjectId: "GITHUB",
    subjectType: "provider",
    userId: "user_1",
    workspaceId: null
  });
  assert.equal(JSON.stringify(memory.auditEvents).includes("github_pat"), false);
  await server.close();

  const refused = await startServer(undefined, () => json({ message: "Bad credentials" }, 401));
  const response = await refused.call("POST", "/providers/github/accounts", { token });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "GITHUB_TOKEN_INVALID");
  assert.equal(refused.memory.providerAccounts.length, 0);
  await refused.server.close();
});

test("only the first ChatGPT login may come from the server itself", async () => {
  const runner = createRunner();
  const { call, memory, server } = await startServer(runner.client);
  const first = await call("POST", "/providers/codex/accounts", { kind: "LOGIN" });

  assert.equal(first.statusCode, 201);
  assert.deepEqual(first.json().account, {
    detail: null,
    id: "account_1",
    kind: "LOGIN",
    label: "ChatGPT login",
    status: "CONNECTING"
  });
  await call("POST", "/providers/codex/accounts", { kind: "LOGIN" });
  // A login from before accounts had their own directory keeps the old one.
  Object.assign(memory.providerAccounts[0] ?? {}, { loginId: null });
  await call("POST", "/providers/accounts/account_1/connect");
  await call("DELETE", "/providers/accounts/account_1");

  assert.deepEqual(runner.calls, [
    {
      name: "start",
      request: { accountId: "account_1", importLocal: true, userId: "user_1" }
    },
    {
      name: "start",
      request: { accountId: "account_2", importLocal: false, userId: "user_1" }
    },
    { name: "start", request: { accountId: null, importLocal: false, userId: "user_1" } },
    { name: "disconnect", request: { accountId: null, userId: "user_1" } }
  ]);

  await server.close();
});

test("signing in again never takes the login of the server", async () => {
  const runner = createRunner();
  const { call, server } = await startServer(runner.client);
  await call("POST", "/providers/codex/accounts", { kind: "LOGIN" });
  await call("POST", "/providers/accounts/account_1/connect");

  assert.deepEqual(
    runner.calls.map(({ request }) => (request as { importLocal: boolean }).importLocal),
    [true, false]
  );
  await server.close();
});

test("a Codex login that is already finished connects the account", async () => {
  const connected = async () => ({ message: "done", status: "CONNECTED" as const });
  const imported = await startServer(createRunner({ startCodexAuth: connected }).client);
  const response = await imported.call("POST", "/providers/codex/accounts", { kind: "LOGIN" });
  assert.equal(response.json().account.status, "CONNECTED");
  assert.equal(imported.memory.providerAccounts[0]?.hasCredential, true);
  await imported.server.close();

  // Nobody followed this sign-in, so the list finds out.
  const later = await startServer(createRunner({ getCodexAuthStatus: connected }).client);
  await later.call("POST", "/providers/codex/accounts", { kind: "LOGIN" });
  assert.equal(later.memory.providerAccounts[0]?.status, "CONNECTING");
  assert.equal((await later.accountsOf("CODEX"))[0].status, "CONNECTED");
  assert.equal(later.memory.providerAccounts[0]?.hasCredential, true);
  await later.server.close();
});

test("a Codex login that cannot start leaves no account behind", async () => {
  const health = await createRunner().client.getHealth();
  const attempts: Array<[Partial<RunnerClient>, string]> = [
    [
      {
        async getHealth() {
          return { ...health, codexCli: { available: false } } as never;
        }
      },
      "CODEX_CLI_NOT_FOUND"
    ],
    [
      {
        async getHealth() {
          return { error: { code: "RUNNER_UNAVAILABLE", message: "fetch failed" } };
        }
      },
      "RUNNER_UNREACHABLE"
    ],
    [
      {
        async startCodexAuth() {
          return { error: { code: "RUNNER_BAD_RESPONSE", message: "broken" } };
        }
      },
      "RUNNER_BAD_RESPONSE"
    ]
  ];

  for (const [overrides, code] of attempts) {
    const { call, memory, server } = await startServer(createRunner(overrides).client);
    const response = await call("POST", "/providers/codex/accounts", { kind: "LOGIN" });

    assert.equal(response.statusCode, 502);
    assert.equal(response.json().error.code, code);
    assert.equal(memory.providerAccounts.length, 0);
    await server.close();
  }
});

test("a login that the runner cannot delete keeps its account", async () => {
  const { call, memory, server } = await startServer(
    createRunner({
      async disconnectCodexAuth() {
        return { error: { code: "RUNNER_UNAVAILABLE", message: "fetch failed" } };
      }
    }).client
  );
  await call("POST", "/providers/codex/accounts", { kind: "LOGIN" });

  assert.equal((await call("DELETE", "/providers/accounts/account_1")).statusCode, 502);
  assert.equal(memory.providerAccounts.length, 1);
  await server.close();
});

test("unsupported providers are refused", async () => {
  const { call, server } = await startServer();
  const response = await call("POST", "/providers/unknown/accounts", { token: key });

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, "Unsupported provider");
  await server.close();
});

test("codex auth events can be read by the dashboard origin", async () => {
  const stores = createMemoryStores();
  const account = await stores.providerStore.create("user_1", {
    authMode: "DEVICE_AUTH",
    provider: "CODEX",
    status: "CONNECTING"
  });
  const server = await createApiServer({
    config,
    providerStore: {
      ...stores.providerStore,
      // Storing the status fails. The stream must still end.
      async update() {
        throw new Error("The database is gone");
      }
    },
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async streamCodexAuthEvents(login, onEvent, signal) {
        assert.deepEqual(login, { accountId: account.id, userId: "user_1" });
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
    `http://127.0.0.1:${address.port}/providers/accounts/${account.id}/login/events`,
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
          async listForUser() {
            return [{ id: "account_1", provider: "GITHUB", status: "CONNECTED" }];
          },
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
