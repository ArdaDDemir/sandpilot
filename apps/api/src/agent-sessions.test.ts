import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunnerAgentSessionStartRequest } from "@sandpilot/shared";
import { encryptAgentCredential } from "./providers/agent-keys.js";
import WebSocket, { WebSocketServer } from "ws";
import { createApiServer } from "./server.js";
import { createSessionToken, sessionCookieName } from "./auth/session.js";
import type { AuthUserRecord } from "./auth/types.js";
import type { AgentSessionRecord, AgentSessionStore } from "./agent-sessions/types.js";
import type { ProviderAccountRecord, ProviderAccountStore } from "./providers/types.js";
import type { RunnerClient } from "./runner/client.js";
import type { WorkspaceRecord, WorkspaceStore } from "./workspaces/types.js";

type MemoryTerminalEvent = {
  agentSessionId: string;
  createdAt: Date;
  data: string;
  stream: "STDOUT" | "STDERR" | "STDIN" | "SYSTEM";
  workspaceId: string;
};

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
  const terminalEvents: MemoryTerminalEvent[] = [];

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
    async markError(workspaceId) {
      const workspace = workspaces.find((item) => item.id === workspaceId);
      if (!workspace) {
        throw new Error("Workspace not found");
      }
      workspace.status = "ERROR";
      return workspace;
    },
    async recordSystemEvent() {},
    async updateAfterCreate() {
      throw new Error("not used");
    },
    async updateStatus(workspaceId, status) {
      const workspace = workspaces.find((item) => item.id === workspaceId);
      if (!workspace) {
        throw new Error("Workspace not found");
      }
      workspace.status = status;
      workspace.updatedAt = now();
      return workspace;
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
    async findActiveForWorkspace(workspaceId) {
      return (
        sessions.find(
          (session) =>
            session.workspaceId === workspaceId &&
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
      return sessions
        .filter((session) => session.workspaceId === workspaceId)
        .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
    },
    async listEventsForSession(workspaceId, agentSessionId) {
      return terminalEvents
        .filter(
          (event) =>
            event.workspaceId === workspaceId && event.agentSessionId === agentSessionId
        )
        .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime());
    },
    async recordEventForSession(input) {
      terminalEvents.push({
        agentSessionId: input.agentSessionId,
        workspaceId: input.workspaceId,
        stream: input.stream,
        data: input.data,
        createdAt: now()
      });
    },
    async updateProviderSessionId(agentSessionId, providerSessionId) {
      const session = sessions.find((item) => item.id === agentSessionId);
      if (!session) {
        throw new Error("Session not found");
      }
      session.providerSessionId = providerSessionId;
      return session;
    },
    async updateStatus(agentSessionId, status, data = {}) {
      const session = sessions.find((item) => item.id === agentSessionId);
      if (!session) {
        throw new Error("Session not found");
      }
      session.status = status;
      session.processId =
        "processId" in data ? (data.processId ?? null) : session.processId;
      session.providerSessionId =
        "providerSessionId" in data
          ? (data.providerSessionId ?? null)
          : session.providerSessionId;
      session.startedAt =
        "startedAt" in data ? (data.startedAt ?? null) : session.startedAt;
      session.endedAt = "endedAt" in data ? (data.endedAt ?? null) : session.endedAt;
      return session;
    }
  };

  return {
    agentSessionStore,
    providers,
    sessions,
    terminalEvents,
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

test("codex agent sessions can be listed for a workspace owner", async () => {
  const memory = createMemory();
  const older = now();
  older.setMinutes(older.getMinutes() - 5);
  memory.sessions.push(
    {
      id: "session_older",
      workspaceId: "workspace_1",
      provider: "CODEX",
      status: "STOPPED",
      branchName: null,
      worktreePath: null,
      processId: "process_older",
      startedAt: older,
      endedAt: now(),
      createdAt: older,
      updatedAt: older
    },
    {
      id: "session_newer",
      workspaceId: "workspace_1",
      provider: "CODEX",
      status: "RUNNING",
      branchName: null,
      worktreePath: null,
      processId: "process_newer",
      startedAt: now(),
      endedAt: null,
      createdAt: now(),
      updatedAt: now()
    },
    {
      id: "session_other_workspace",
      workspaceId: "workspace_2",
      provider: "CODEX",
      status: "STOPPED",
      branchName: null,
      worktreePath: null,
      processId: "process_other",
      startedAt: now(),
      endedAt: now(),
      createdAt: now(),
      updatedAt: now()
    }
  );
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: createRunnerClient(),
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/agent-sessions",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(
    response.json().agentSessions.map((session: { id: string }) => session.id),
    ["session_newer", "session_older"]
  );

  await server.close();
});

test("codex agent session events can be replayed for a workspace owner", async () => {
  const memory = createMemory();
  memory.sessions.push({
    id: "session_1",
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "STOPPED",
    branchName: null,
    worktreePath: null,
    processId: "process_1",
    startedAt: now(),
    endedAt: now(),
    createdAt: now(),
    updatedAt: now()
  });
  const first = now();
  const second = now();
  second.setSeconds(second.getSeconds() + 1);
  memory.terminalEvents.push(
    {
      agentSessionId: "session_1",
      workspaceId: "workspace_1",
      stream: "STDOUT",
      data: "> hello codex\r\n",
      createdAt: first
    },
    {
      agentSessionId: "session_1",
      workspaceId: "workspace_1",
      stream: "STDOUT",
      data: "Hi. What do you want to work on?\r\n",
      createdAt: second
    },
    {
      agentSessionId: "session_other",
      workspaceId: "workspace_1",
      stream: "STDOUT",
      data: "not this session",
      createdAt: second
    }
  );
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: createRunnerClient(),
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/agent-sessions/session_1/events",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(
    response.json().events.map((event: { data: string }) => event.data),
    ["> hello codex\r\n", "Hi. What do you want to work on?\r\n"]
  );

  await server.close();
});

test("codex agent session resumes a stopped provider session", async () => {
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
    id: "session_1",
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "STOPPED",
    branchName: null,
    worktreePath: null,
    processId: "process_1",
    providerSessionId: "019decfd-a722-7570-bb9c-bd51b394663d",
    startedAt: now(),
    endedAt: now(),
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
          processId: "process_resumed",
          status: "RUNNING"
        };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/agent-sessions/session_1/resume",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(calls[0], {
    agentSessionId: "session_1",
    containerId: "container_1",
    resumeProviderSessionId: "019decfd-a722-7570-bb9c-bd51b394663d",
    userId: "user_1",
    workspaceId: "workspace_1"
  });
  assert.equal(response.json().agentSession.status, "RUNNING");
  assert.equal(memory.sessions[0]?.endedAt, null);

  await server.close();
});

test("codex agent session stream persists output and captures resume id", async () => {
  const memory = createMemory();
  memory.sessions.push({
    id: "session_1",
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "RUNNING",
    branchName: null,
    worktreePath: null,
    processId: "process_1",
    providerSessionId: null,
    startedAt: now(),
    endedAt: null,
    createdAt: now(),
    updatedAt: now()
  });
  const runnerServer = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => {
    runnerServer.once("listening", resolve);
  });
  const runnerAddress = runnerServer.address();

  if (!runnerAddress || typeof runnerAddress === "string") {
    await new Promise<void>((resolve) => runnerServer.close(() => resolve()));
    throw new Error("Expected runner server address");
  }

  runnerServer.on("connection", (socket) => {
    socket.send(
      JSON.stringify({
        type: "output",
        data: "To continue this session, run codex resume 019decfd-a722-7570-bb9c-bd51b394663d\r\n"
      })
    );
  });

  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config: {
      ...config,
      runnerUrl: `http://127.0.0.1:${runnerAddress.port}`
    },
    providerStore: memory.providerStore,
    runnerClient: createRunnerClient(),
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  try {
    await server.listen({ port: 0 });
    const apiAddress = server.server.address();

    if (!apiAddress || typeof apiAddress === "string") {
      throw new Error("Expected API server address");
    }

    const cookie = await authCookieFor("user_1");
    const message = await new Promise<string>((resolve, reject) => {
      const socket = new WebSocket(
        `ws://127.0.0.1:${apiAddress.port}/workspaces/workspace_1/agent-sessions/session_1/stream`,
        {
          headers: {
            cookie
          }
        }
      );
      const timeout = setTimeout(() => {
        socket.close();
        reject(new Error("Timed out waiting for agent session stream output"));
      }, 3000);
      socket.on("message", (data) => {
        clearTimeout(timeout);
        socket.close();
        resolve(data.toString());
      });
      socket.on("close", (code, reason) => {
        clearTimeout(timeout);
        reject(
          new Error(
            `Agent session stream closed before output: ${code} ${reason.toString()}`
          )
        );
      });
      socket.on("error", reject);
    });

    assert.match(message, /019decfd-a722-7570-bb9c-bd51b394663d/);
    assert.equal(memory.terminalEvents[0]?.agentSessionId, "session_1");
    assert.match(memory.terminalEvents[0]?.data ?? "", /codex resume/);
    assert.equal(
      memory.sessions[0]?.providerSessionId,
      "019decfd-a722-7570-bb9c-bd51b394663d"
    );
  } finally {
    await server.close();
    await new Promise<void>((resolve) => runnerServer.close(() => resolve()));
  }
});

test("codex agent session stream stores replayed output once and in order", async () => {
  const memory = createMemory();
  memory.sessions.push({
    id: "session_1",
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "RUNNING",
    branchName: null,
    worktreePath: null,
    processId: "process_1",
    providerSessionId: null,
    startedAt: now(),
    endedAt: null,
    createdAt: now(),
    updatedAt: now()
  });
  const runnerServer = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => {
    runnerServer.once("listening", resolve);
  });
  const runnerAddress = runnerServer.address();

  if (!runnerAddress || typeof runnerAddress === "string") {
    await new Promise<void>((resolve) => runnerServer.close(() => resolve()));
    throw new Error("Expected runner server address");
  }

  runnerServer.on("connection", (socket) => {
    for (const seq of [1, 2, 3]) {
      socket.send(JSON.stringify({ type: "output", data: `part ${seq}`, seq }));
    }
  });

  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config: {
      ...config,
      runnerUrl: `http://127.0.0.1:${runnerAddress.port}`
    },
    providerStore: memory.providerStore,
    runnerClient: createRunnerClient(),
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  try {
    await server.listen({ port: 0 });
    const apiAddress = server.server.address();

    if (!apiAddress || typeof apiAddress === "string") {
      throw new Error("Expected API server address");
    }

    const cookie = await authCookieFor("user_1");
    // Slow first writes reorder the transcript unless they are queued.
    const store = memory.agentSessionStore;
    const record = store.recordEventForSession?.bind(store);
    let delay = 40;
    store.recordEventForSession = async (input) => {
      const wait = delay;
      delay = Math.max(0, delay - 20);
      await new Promise((resolve) => setTimeout(resolve, wait));
      await record?.(input);
    };

    for (let connection = 0; connection < 2; connection += 1) {
      await new Promise<void>((resolve, reject) => {
        let received = 0;
        const socket = new WebSocket(
          `ws://127.0.0.1:${apiAddress.port}/workspaces/workspace_1/agent-sessions/session_1/stream`,
          { headers: { cookie } }
        );
        socket.on("message", () => {
          received += 1;

          if (received === 3) {
            socket.close();
          }
        });
        socket.on("close", () => resolve());
        socket.on("error", reject);
      });
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(
      memory.terminalEvents.map((event) => event.data),
      ["part 1", "part 2", "part 3"]
    );
  } finally {
    await server.close();
    await new Promise<void>((resolve) => runnerServer.close(() => resolve()));
  }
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

test("codex agent session reconciles stopped Docker containers before starting", async () => {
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
  let startCalled = false;
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async inspectWorkspace() {
        return {
          containerId: "container_1",
          status: "STOPPED"
        };
      },
      async startCodexSession() {
        startCalled = true;
        throw new Error("Codex should not start for stopped containers");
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

  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error, "Workspace must be running before starting Codex");
  assert.equal(startCalled, false);
  assert.equal((await memory.workspaceStore.findForUser("user_1", "workspace_1"))?.status, "STOPPED");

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

test("codex agent session clears stale running database sessions before starting", async () => {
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
    id: "session_stale",
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "RUNNING",
    branchName: null,
    worktreePath: null,
    processId: "session_stale",
    startedAt: now(),
    endedAt: null,
    createdAt: now(),
    updatedAt: now()
  });
  let started = false;
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: memory.providerStore,
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async getAgentSessionStatus(request) {
        assert.deepEqual(request, {
          agentSessionId: "session_stale"
        });
        return {
          status: "STOPPED"
        };
      },
      async startCodexSession() {
        started = true;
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
  assert.equal(started, true);
  assert.equal(memory.sessions[0]?.status, "STOPPED");
  assert.equal(memory.sessions[1]?.status, "RUNNING");

  await server.close();
});

const startAgentServer = async (
  encryptedBlob?: string
) => {
  const memory = createMemory();
  const calls: RunnerAgentSessionStartRequest[] = [];
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: {
      ...memory.providerStore,
      async getCredential() {
        return encryptedBlob ? { encryptedBlob, storageMode: "DB_ENCRYPTED" } : null;
      }
    },
    runnerClient: {
      ...createRunnerClient(),
      async startAgentSession(request) {
        calls.push(request);
        return { processId: "process_1", status: "RUNNING" };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  const post = async (path: string, provider?: string) =>
    server.inject({
      method: "POST",
      url: `/workspaces/workspace_1/agent-sessions${path}`,
      headers: { cookie: await authCookieFor("user_1") },
      payload: provider ? { provider } : undefined
    });

  return { calls, memory, post, server };
};

test("OpenCode starts with the stored key and resumes the same conversation", async () => {
  const credential = { apiKey: "test-key-0123456789", modelProvider: "openai" as const };
  const { calls, memory, post, server } = await startAgentServer(
    encryptAgentCredential(credential, config.authSecret)
  );
  const created = await post("", "OPENCODE");

  assert.equal(created.statusCode, 201);
  assert.equal(created.body.includes("test-key"), false);
  assert.deepEqual(calls[0]?.credential, credential);
  assert.match(calls[0]?.providerSessionId ?? "", /^ses_[0-9a-f]{32}$/);

  const session = memory.sessions[0];
  assert.ok(session);
  assert.equal(session.providerSessionId, calls[0]?.providerSessionId);
  session.status = "STOPPED";

  assert.equal((await post(`/${session.id}/resume`)).statusCode, 200);
  assert.equal(calls[1]?.providerSessionId, calls[0]?.providerSessionId);

  await server.close();
});

test("Claude Code starts without a stored key, OpenCode does not", async () => {
  const { calls, post, server } = await startAgentServer();
  const opencode = await post("", "OPENCODE");

  assert.equal(opencode.statusCode, 409);
  assert.equal(opencode.json().error, "OpenCode provider is not connected");
  assert.equal((await post("", "CLAUDE")).statusCode, 201);
  assert.equal(calls[0]?.credential, null);

  // One agent at a time, whichever it is.
  const second = await post("", "CLAUDE");
  assert.equal(second.statusCode, 409);
  assert.equal(second.json().error, "A Claude Code session is already running");

  await server.close();
});

test("a key stored under another AUTH_SECRET asks to reconnect", async () => {
  const { calls, post, server } = await startAgentServer(
    encryptAgentCredential(
      { apiKey: "test-key-0123456789", modelProvider: "anthropic" },
      "another-secret-that-was-used-before"
    )
  );
  const response = await post("", "CLAUDE");

  assert.equal(response.statusCode, 409);
  assert.match(response.json().error, /AUTH_SECRET changed/);
  assert.equal(calls.length, 0);

  await server.close();
});
