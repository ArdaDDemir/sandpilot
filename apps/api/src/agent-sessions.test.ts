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

