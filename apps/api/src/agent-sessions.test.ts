import assert from "node:assert/strict";
import { test } from "node:test";
import { createApiServer } from "./server.js";
import { createSessionToken, sessionCookieName } from "./auth/session.js";
import type { AuthUserRecord } from "./auth/types.js";
import type { AgentSessionRecord, AgentSessionStore } from "./agent-sessions/types.js";
import type { ProviderAccountRecord, ProviderAccountStore } from "./providers/types.js";
import type { RunnerClient } from "./runner/client.js";
import type { WorkspaceRecord, WorkspaceStore } from "./workspaces/types.js";

const config = {
  apiPort: 4000,
  authSecret: "test-secret-with-at-least-32-characters",
  corsOrigin: "http://localhost:3000",
  databaseUrl: "postgresql://example",
  publicApiUrl: "http://localhost:4000",
  redisUrl: "redis://localhost:6379",
  runnerPort: 4001,
  runnerUrl: "http://localhost:4001",
  sandpilotSecretsDir: ".sandpilot/test-secrets",
  workspaceImage: "sandpilot-workspace:test"
};

const now = () => new Date();

const createMemory = () => {
  const users: AuthUserRecord[] = [
    {
      id: "user_1",
      email: "admin@sandpilot.local",
      name: "Admin",
      passwordHash: "hash",
      createdAt: now(),
      updatedAt: now()
    },
    {
      id: "user_2",
      email: "second@sandpilot.local",
      name: "Second",
      passwordHash: "hash",
      createdAt: now(),
      updatedAt: now()
    }
  ];
  const providers: ProviderAccountRecord[] = [];
  const workspaces: WorkspaceRecord[] = [
    {
      id: "workspace_1",
      userId: "user_1",
      name: "Owned",
      repoUrl: null,
      defaultBranch: null,
      containerId: "container_1",
      volumeName: "sandpilot_vol_workspace_1",
      status: "RUNNING",
      createdAt: now(),
      updatedAt: now()
    },
    {
      id: "workspace_2",
      userId: "user_2",
      name: "Other",
      repoUrl: null,
      defaultBranch: null,
      containerId: "container_2",
      volumeName: "sandpilot_vol_workspace_2",
      status: "RUNNING",
      createdAt: now(),
      updatedAt: now()
    }
  ];
  const sessions: AgentSessionRecord[] = [];

  const providerStore: ProviderAccountStore = {
    async disconnect() {
      throw new Error("not used");
    },
    async listForUser(userId) {
      return providers.filter((provider) => provider.userId === userId);
    },
    async startConnect() {
      throw new Error("not used");
    },
    async updateStatus() {
      throw new Error("not used");
    }
  };
  const workspaceStore: WorkspaceStore = {
    async create() {
      throw new Error("not used");
    },
    async delete() {
      throw new Error("not used");
    },
    async findForUser(userId, workspaceId) {
      return (
        workspaces.find(
          (workspace) => workspace.userId === userId && workspace.id === workspaceId
        ) ?? null
      );
    },
    async listForUser(userId) {
      return workspaces.filter((workspace) => workspace.userId === userId);
    },
    async markError() {
      throw new Error("not used");
    },
    async recordSystemEvent() {},
    async updateAfterCreate() {
      throw new Error("not used");
    },
    async updateStatus() {
      throw new Error("not used");
    }
  };
  const agentSessionStore: AgentSessionStore = {
    async create(input) {
      const session: AgentSessionRecord = {
        id: `session_${sessions.length + 1}`,
        workspaceId: input.workspaceId,
        provider: input.provider,
        status: "STARTING",
        branchName: null,
        worktreePath: null,
        processId: null,
        startedAt: null,
        endedAt: null,
        createdAt: now(),
        updatedAt: now()
      };
      sessions.push(session);
      return session;
    },
    async findActiveForWorkspace(workspaceId, provider) {
      return (
        sessions.find(
          (session) =>
            session.workspaceId === workspaceId &&
            session.provider === provider &&
            (session.status === "STARTING" || session.status === "RUNNING")
        ) ?? null
      );
    },
    async findForWorkspace(workspaceId, agentSessionId) {
      return (
        sessions.find(
          (session) => session.workspaceId === workspaceId && session.id === agentSessionId
        ) ?? null
      );
    },
    async listForWorkspace(workspaceId) {
      return sessions.filter((session) => session.workspaceId === workspaceId);
    },
    async updateStatus(agentSessionId, status, data = {}) {
      const session = sessions.find((item) => item.id === agentSessionId);
      if (!session) {
        throw new Error("Session not found");
      }
      session.status = status;
      session.processId = data.processId ?? session.processId;
      session.startedAt = data.startedAt ?? session.startedAt;
      session.endedAt = data.endedAt ?? session.endedAt;
      return session;
    }
  };

  return {
    agentSessionStore,
    providers,
    sessions,
    providerStore,
    userStore: {
      async createUser(): Promise<AuthUserRecord> {
        throw new Error("not used");
      },
      async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
        return users.find((user) => user.email === email) ?? null;
      },
      async findUserById(id: string): Promise<AuthUserRecord | null> {
        return users.find((user) => user.id === id) ?? null;
      }
    },
    workspaceStore
  };
};

const authCookieFor = async (userId: string) => {
  const token = await createSessionToken(userId, config.authSecret);
  return `${sessionCookieName}=${token}`;
};

const createRunnerClient = (): RunnerClient => ({
  async getHealth() {
    throw new Error("not used");
  },
  async startCodexSession() {
    return {
      processId: "process_1",
      status: "RUNNING"
    };
  }
});

test("codex agent session requires connected Codex provider", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: createRunnerClient(),
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/agent-sessions",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      provider: "CODEX"
    }
  });

  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error, "Codex provider is not connected");

  await server.close();
});

test("codex agent session is scoped to workspace owner", async () => {
  const memory = createMemory();
  memory.providers.push({
    id: "provider_1",
    userId: "user_1",
    provider: "CODEX",
    status: "CONNECTED",
    authMode: "DEVICE_AUTH",
    displayName: null,
    lastVerifiedAt: null,
    hasCredential: true,
    createdAt: now(),
    updatedAt: now()
  });
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: createRunnerClient(),
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_2/agent-sessions",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      provider: "CODEX"
    }
  });

  assert.equal(response.statusCode, 404);

  await server.close();
});

test("codex agent session starts and persists RUNNING status", async () => {
  const memory = createMemory();
  memory.providers.push({
    id: "provider_1",
    userId: "user_1",
    provider: "CODEX",
    status: "CONNECTED",
    authMode: "DEVICE_AUTH",
    displayName: null,
    lastVerifiedAt: null,
    hasCredential: true,
    createdAt: now(),
    updatedAt: now()
  });
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: createRunnerClient(),
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/agent-sessions",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      provider: "CODEX"
    }
  });

  assert.equal(response.statusCode, 201);
  assert.equal(response.json().agentSession.status, "RUNNING");
  assert.equal(memory.sessions[0]?.processId, "process_1");

  await server.close();
});

test("codex agent session requires a running workspace", async () => {
  const memory = createMemory();
  memory.providers.push({
    id: "provider_1",
    userId: "user_1",
    provider: "CODEX",
    status: "CONNECTED",
    authMode: "DEVICE_AUTH",
    displayName: null,
    lastVerifiedAt: null,
    hasCredential: true,
    createdAt: now(),
    updatedAt: now()
  });
  const workspace = await memory.workspaceStore.findForUser("user_1", "workspace_1");
  if (workspace) {
    workspace.status = "STOPPED";
  }
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: createRunnerClient(),
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/agent-sessions",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      provider: "CODEX"
    }
  });

  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error, "Workspace must be running before starting Codex");

  await server.close();
});

test("codex agent session sends the current user id to the runner", async () => {
  const memory = createMemory();
  memory.providers.push({
    id: "provider_1",
    userId: "user_1",
    provider: "CODEX",
    status: "CONNECTED",
    authMode: "DEVICE_AUTH",
    displayName: null,
    lastVerifiedAt: null,
    hasCredential: true,
    createdAt: now(),
    updatedAt: now()
  });
  const calls: unknown[] = [];
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async startCodexSession(request) {
        calls.push(request);
        return {
          processId: "process_1",
          status: "RUNNING"
        };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/agent-sessions",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      provider: "CODEX"
    }
  });

  assert.equal(response.statusCode, 201);
  assert.equal((calls[0] as { userId: string }).userId, "user_1");

  await server.close();
});

test("codex agent session surfaces missing credential errors", async () => {
  const memory = createMemory();
  memory.providers.push({
    id: "provider_1",
    userId: "user_1",
    provider: "CODEX",
    status: "CONNECTED",
    authMode: "DEVICE_AUTH",
    displayName: null,
    lastVerifiedAt: null,
    hasCredential: true,
    createdAt: now(),
    updatedAt: now()
  });
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async startCodexSession() {
        return {
          error: {
            code: "CODEX_CREDENTIALS_NOT_FOUND",
            message: "Codex credentials were not found for this user."
          }
        };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/agent-sessions",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      provider: "CODEX"
    }
  });

  assert.equal(response.statusCode, 502);
  assert.equal(response.json().error.code, "CODEX_CREDENTIALS_NOT_FOUND");
  assert.equal(memory.sessions[0]?.status, "ERROR");

  await server.close();
});

test("codex workspace diagnostics are scoped to workspace owner", async () => {
  const memory = createMemory();
  const calls: unknown[] = [];
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async getCodexWorkspaceDiagnostics(request) {
        calls.push(request);
        return {
          checks: [
            {
              id: "workspace-codex-cli",
              label: "Workspace Codex CLI",
              message: "Codex CLI is available.",
              status: "OK"
            }
          ]
        };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const other = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_2/agent-sessions/codex/diagnostics",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });
  assert.equal(other.statusCode, 404);

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/agent-sessions/codex/diagnostics",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().checks[0].id, "workspace-codex-cli");
  assert.deepEqual(calls[0], {
    containerId: "container_1",
    userId: "user_1"
  });

  await server.close();
});

test("codex agent session allows only one active session per workspace", async () => {
  const memory = createMemory();
  memory.providers.push({
    id: "provider_1",
    userId: "user_1",
    provider: "CODEX",
    status: "CONNECTED",
    authMode: "DEVICE_AUTH",
    displayName: null,
    lastVerifiedAt: null,
    hasCredential: true,
    createdAt: now(),
    updatedAt: now()
  });
  memory.sessions.push({
    id: "session_existing",
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "RUNNING",
    branchName: null,
    worktreePath: null,
    processId: "process_existing",
    startedAt: now(),
    endedAt: null,
    createdAt: now(),
    updatedAt: now()
  });
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: createRunnerClient(),
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/agent-sessions",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      provider: "CODEX"
    }
  });

  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error, "A Codex session is already running");

  await server.close();
});
