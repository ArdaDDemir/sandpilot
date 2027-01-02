import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  RunnerAgentSessionStartRequest,
  RunnerCodexSessionStartRequest
} from "@sandpilot/shared";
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

const unused = async (): Promise<never> => {
  throw new Error("not used");
};

const createAccount = (
  id: string,
  changes: Partial<ProviderAccountRecord> & Pick<ProviderAccountRecord, "provider">
): ProviderAccountRecord => ({
  authMode: "API_KEY",
  createdAt: now(),
  displayName: null,
  hasCredential: true,
  id,
  label: null,
  lastVerifiedAt: null,
  loginId: id,
  status: "CONNECTED",
  updatedAt: now(),
  userId: "user_1",
  ...changes
});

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
    async listForUser(userId) {
      return providers.filter((provider) => provider.userId === userId);
    },
    async getCredential() {
      return null;
    },
    create: unused,
    remove: unused,
    update: unused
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
        ...input,
        id: `session_${sessions.length + 1}`,
        status: "STARTING",
        processId: null,
        startedAt: null,
        endedAt: null,
        createdAt: now(),
        updatedAt: now()
      };
      sessions.push(session);
      return session;
    },
    async findActiveInFolder(workspaceId, worktreePath) {
      return (
        sessions.find(
          (session) =>
            session.workspaceId === workspaceId &&
            session.worktreePath === worktreePath &&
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
    async updateTitle(agentSessionId, title) {
      const session = sessions.find((item) => item.id === agentSessionId);
      if (!session) {
        throw new Error("Session not found");
      }
      session.title = title;
      return session;
    },
    async updateStatus(agentSessionId, status, data = {}) {
      const session = sessions.find((item) => item.id === agentSessionId);
      if (!session) {
        throw new Error("Session not found");
      }
      session.status = status;
      session.accountId = "accountId" in data ? (data.accountId ?? null) : session.accountId;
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
  assert.equal(response.json().error, "Add an account for Codex under Accounts first.");

  await server.close();
});

test("codex agent session is scoped to workspace owner", async () => {
  const memory = createMemory();
  memory.providers.push(
    createAccount("provider_1", { authMode: "DEVICE_AUTH", provider: "CODEX" })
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
  memory.providers.push(
    createAccount("provider_1", { authMode: "DEVICE_AUTH", provider: "CODEX" })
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
      accountId: null,
      workspaceId: "workspace_1",
      provider: "CODEX",
      status: "STOPPED",
      title: null,
      issueNumber: null,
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
      accountId: null,
      workspaceId: "workspace_1",
      provider: "CODEX",
      status: "RUNNING",
      title: null,
      issueNumber: null,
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
      accountId: null,
      workspaceId: "workspace_2",
      provider: "CODEX",
      status: "STOPPED",
      title: null,
      issueNumber: null,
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
    accountId: null,
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "STOPPED",
    title: null,
    issueNumber: null,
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
  memory.providers.push(
    createAccount("provider_1", { authMode: "DEVICE_AUTH", provider: "CODEX" })
  );
  memory.sessions.push({
    id: "session_1",
    accountId: null,
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "STOPPED",
    title: null,
    issueNumber: null,
    branchName: null,
    worktreePath: null,
    processId: "process_1",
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
    accountId: "provider_1",
    agentSessionId: "session_1",
    containerId: "container_1",
    credential: null,
    prompt: null,
    resume: true,
    userId: "user_1",
    workspaceId: "workspace_1",
    worktree: null
  });
  assert.equal(response.json().agentSession.status, "RUNNING");
  assert.equal(memory.sessions[0]?.endedAt, null);

  await server.close();
});

test("codex agent session stream persists output", async () => {
  const memory = createMemory();
  memory.sessions.push({
    id: "session_1",
    accountId: null,
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "RUNNING",
    title: null,
    issueNumber: null,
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
        data: "Edited app.js\r\n"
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

    assert.match(message, /Edited app\.js/);
    assert.equal(memory.terminalEvents[0]?.agentSessionId, "session_1");
    assert.equal(memory.terminalEvents[0]?.data, "Edited app.js\r\n");
  } finally {
    await server.close();
    await new Promise<void>((resolve) => runnerServer.close(() => resolve()));
  }
});

test("codex agent session stream stores replayed output once and in order", async () => {
  const memory = createMemory();
  memory.sessions.push({
    id: "session_1",
    accountId: null,
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "RUNNING",
    title: null,
    issueNumber: null,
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
  memory.providers.push(
    createAccount("provider_1", { authMode: "DEVICE_AUTH", provider: "CODEX" })
  );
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
  memory.providers.push(
    createAccount("provider_1", { authMode: "DEVICE_AUTH", provider: "CODEX" })
  );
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
  memory.providers.push(
    createAccount("provider_1", { authMode: "DEVICE_AUTH", provider: "CODEX" })
  );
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
  memory.providers.push(
    createAccount("provider_1", { authMode: "DEVICE_AUTH", provider: "CODEX" })
  );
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
  assert.deepEqual(
    response.json().checks.at(-1),
    {
      id: "codex-account",
      label: "Codex account",
      message: "Add an account for Codex under Accounts first.",
      status: "ERROR"
    }
  );
  assert.deepEqual(calls[0], { containerId: "container_1" });

  await server.close();
});

test("codex agent session allows only one active session per folder", async () => {
  const memory = createMemory();
  memory.providers.push(
    createAccount("provider_1", { authMode: "DEVICE_AUTH", provider: "CODEX" })
  );
  memory.sessions.push({
    id: "session_existing",
    accountId: null,
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "RUNNING",
    title: null,
    issueNumber: null,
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
  assert.equal(
    response.json().error,
    "A Codex session already runs in the project folder. Stop it first, or start this one on another branch."
  );

  await server.close();
});

test("codex agent session clears stale running database sessions before starting", async () => {
  const memory = createMemory();
  memory.providers.push(
    createAccount("provider_1", { authMode: "DEVICE_AUTH", provider: "CODEX" })
  );
  memory.sessions.push({
    id: "session_stale",
    accountId: null,
    workspaceId: "workspace_1",
    provider: "CODEX",
    status: "RUNNING",
    title: null,
    issueNumber: null,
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

const keyOf = (name: string) => ({
  apiKey: `test-key-0123456789-${name}`,
  modelProvider: "anthropic" as const
});

/** Each account with a key has one that ends with its id. */
const startAgentServer = async (
  accounts: ProviderAccountRecord[],
  storedSecret = config.authSecret,
  runner: Partial<RunnerClient> = {}
) => {
  const memory = createMemory();
  memory.providers.push(...accounts);
  const calls: RunnerAgentSessionStartRequest[] = [];
  const codexCalls: RunnerCodexSessionStartRequest[] = [];
  const server = await createApiServer({
    agentSessionStore: memory.agentSessionStore,
    config,
    providerStore: {
      ...memory.providerStore,
      async getCredential(userId, accountId) {
        assert.equal(userId, "user_1");
        return {
          encryptedBlob: encryptAgentCredential(keyOf(accountId), storedSecret),
          storageMode: "DB_ENCRYPTED"
        };
      }
    },
    runnerClient: {
      ...createRunnerClient(),
      async startAgentSession(request) {
        calls.push(request);
        return { processId: "process_1", status: "RUNNING" };
      },
      async startCodexSession(request) {
        codexCalls.push(request);
        return { processId: "process_1", status: "RUNNING" };
      },
      ...runner
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  const post = async (path: string, payload?: object) =>
    server.inject({
      method: "POST",
      url: `/workspaces/workspace_1/agent-sessions${path}`,
      headers: { cookie: await authCookieFor("user_1") },
      payload
    });
  /** Stops the newest session, and resumes it. */
  const resume = async (payload?: object) => {
    const session = memory.sessions.at(-1);
    assert.ok(session);
    session.status = "STOPPED";
    return post(`/${session.id}/resume`, payload);
  };

  const get = async (path = "") =>
    server.inject({
      url: `/workspaces/workspace_1/agent-sessions${path}`,
      headers: { cookie: await authCookieFor("user_1") }
    });

  return { calls, codexCalls, get, memory, post, resume, server };
};

test("a session starts with the chosen account and can continue with another one", async () => {
  const { calls, memory, post, resume, server } = await startAgentServer([
    createAccount("first", { provider: "CLAUDE" }),
    createAccount("second", { provider: "CLAUDE" }),
    createAccount("subscription", { authMode: "OAUTH_FILE", provider: "CLAUDE" })
  ]);
  const created = await post("", { accountId: "second", provider: "CLAUDE" });

  assert.equal(created.statusCode, 201);
  assert.equal(created.json().agentSession.accountId, "second");
  assert.equal(created.body.includes("test-key"), false);

  assert.equal((await resume()).json().agentSession.accountId, "second");
  await resume({ accountId: "subscription" });
  assert.equal(memory.sessions[0]?.accountId, "subscription");
  await resume({ accountId: null });
  // Without an account it goes on with the sign-in of the workspace.
  await resume();

  assert.deepEqual(
    calls.map(({ credential, loginProfile }) => [credential, loginProfile]),
    [
      [keyOf("second"), null],
      [keyOf("second"), null],
      [null, "subscription"],
      [null, null],
      [null, null]
    ]
  );
  assert.equal(new Set(calls.map(({ providerSessionId }) => providerSessionId)).size, 1);

  await server.close();
});

test("a session whose account was removed asks for another one", async () => {
  const { calls, memory, post, resume, server } = await startAgentServer([
    createAccount("first", { provider: "CLAUDE" }),
    createAccount("second", { provider: "CLAUDE" })
  ]);
  await post("", { accountId: "first", provider: "CLAUDE" });
  memory.providers.shift();

  const refused = await resume();
  assert.equal(refused.statusCode, 409);
  assert.match(refused.json().error, /was removed/);
  assert.equal(calls.length, 1);

  assert.equal((await resume({ accountId: "second" })).json().agentSession.accountId, "second");
  await server.close();
});

test("Codex continues with a login or with a key", async () => {
  const { codexCalls, memory, post, resume, server } = await startAgentServer([
    createAccount("login", { authMode: "DEVICE_AUTH", loginId: null, provider: "CODEX" }),
    createAccount("key", { provider: "CODEX" })
  ]);
  await post("", { provider: "CODEX" });
  await resume({ accountId: "key", prompt: "Show minutes" });

  assert.deepEqual(
    codexCalls.map(({ accountId, credential, prompt, resume: resumes }) => [
      accountId,
      credential,
      resumes,
      prompt
    ]),
    [
      [null, null, false, null],
      ["key", keyOf("key"), true, "Show minutes"]
    ]
  );
  assert.equal(memory.sessions[0]?.title, "Show minutes");
  assert.equal((await resume({ prompt: "x".repeat(20_001) })).statusCode, 400);

  await server.close();
});

test("OpenCode starts with the stored key and resumes the same conversation", async () => {
  const { calls, memory, post, resume, server } = await startAgentServer([
    createAccount("first", { provider: "OPENCODE" })
  ]);

  assert.equal((await post("", { provider: "OPENCODE" })).statusCode, 201);
  assert.deepEqual(calls[0]?.credential, keyOf("first"));
  assert.match(calls[0]?.providerSessionId ?? "", /^ses_[0-9a-f]{32}$/);
  assert.equal(memory.sessions[0]?.providerSessionId, calls[0]?.providerSessionId);

  assert.equal((await resume()).statusCode, 200);
  assert.equal(calls[1]?.providerSessionId, calls[0]?.providerSessionId);

  await server.close();
});

test("Claude Code starts without an account, OpenCode does not", async () => {
  const { calls, post, server } = await startAgentServer([]);
  const opencode = await post("", { provider: "OPENCODE" });

  assert.equal(opencode.statusCode, 409);
  assert.equal(opencode.json().error, "Add an account for OpenCode under Accounts first.");
  assert.equal((await post("", { provider: "CLAUDE" })).statusCode, 201);
  assert.equal(calls[0]?.credential, null);

  // One agent in a folder at a time, whichever it is.
  const second = await post("", { provider: "CLAUDE" });
  assert.equal(second.statusCode, 409);
  assert.match(second.json().error, /^A Claude Code session already runs in the project folder/);

  await server.close();
});

test("accounts that cannot be used are refused with a way out", async () => {
  const { calls, memory, post, server } = await startAgentServer([
    createAccount("codex", { provider: "CODEX" }),
    createAccount("failed", { label: "Work", provider: "CLAUDE", status: "ERROR" }),
    createAccount("foreign", { provider: "CLAUDE", userId: "user_2" })
  ]);

  for (const [accountId, status, error] of [
    ["codex", 409, /was removed/],
    ["foreign", 409, /was removed/],
    ["missing", 409, /was removed/],
    ["failed", 409, /"Work" is not connected/],
    [5, 400, /must be a string or null/]
  ] as const) {
    const response = await post("", { accountId, provider: "CLAUDE" });
    assert.equal(response.statusCode, status);
    assert.match(response.json().error, error);
  }

  assert.equal(calls.length, 0);
  assert.equal(memory.sessions.length, 0);
  await server.close();
});

test("a key stored under another AUTH_SECRET asks for a new one", async () => {
  const { calls, post, server } = await startAgentServer(
    [createAccount("first", { provider: "CLAUDE" })],
    "another-secret-that-was-used-before"
  );
  const response = await post("", { provider: "CLAUDE" });

  assert.equal(response.statusCode, 409);
  assert.match(response.json().error, /AUTH_SECRET changed/);
  assert.equal(calls.length, 0);

  await server.close();
});

/** A runner that keeps folders, as the real one does with Git. */
const createFolders = () => {
  const folders = new Map<string, string>();
  const removed: unknown[] = [];
  const runner: Partial<RunnerClient> = {
    async addWorkspaceWorktree({ branch, name = null }) {
      if (branch === "main") {
        return {
          error: { code: "INVALID_GIT_INPUT", message: "The project folder is on main." }
        };
      }

      const open = Array.from(folders).find(([, item]) => item === branch)?.[0];
      const folder = open ?? name ?? branch.replaceAll("/", "-");
      folders.set(folder, branch);

      return { branch, created: !open, name: folder };
    },
    async listWorkspaceWorktrees() {
      return {
        current: "main",
        worktrees: Array.from(folders, ([name, branch]) => ({ branch, name }))
      };
    },
    async removeWorkspaceWorktree(request) {
      removed.push(request);
      folders.delete(request.worktree);

      return { status: "REMOVED" };
    }
  };

  return { folders, removed, runner };
};

test("agents on different branches work next to each other, each in its own folder", async () => {
  const { folders, runner } = createFolders();
  const { calls, codexCalls, memory, post, resume, server } = await startAgentServer(
    [createAccount("key", { provider: "CODEX" })],
    undefined,
    runner
  );

  const claude = await post("", {
    branch: "fix/timer",
    issueNumber: 12,
    prompt: "## Show minutes\n\nThe list shows seconds.",
    provider: "CLAUDE"
  });
  const codex = await post("", { branch: "docs", provider: "CODEX", title: "Write docs" });
  const project = await post("", { provider: "CLAUDE" });

  assert.deepEqual([claude, codex, project].map(({ statusCode }) => statusCode), [201, 201, 201]);
  assert.deepEqual(
    memory.sessions.map(({ branchName, issueNumber, title, worktreePath }) => [
      title,
      issueNumber,
      branchName,
      worktreePath
    ]),
    [
      ["Show minutes", 12, "fix/timer", "/workspace/.sandpilot/worktrees/fix-timer"],
      ["Write docs", null, "docs", "/workspace/.sandpilot/worktrees/docs"],
      [null, null, null, null]
    ]
  );
  assert.equal(claude.json().agentSession.activity, "WORKING");
  assert.deepEqual(
    [...calls, ...codexCalls].map(({ prompt, worktree }) => [worktree, prompt]),
    [
      ["fix-timer", "## Show minutes\n\nThe list shows seconds."],
      [null, null],
      ["docs", null]
    ]
  );

  const sameBranch = await post("", { branch: "docs", provider: "CLAUDE" });
  assert.equal(sameBranch.statusCode, 409);
  assert.match(sameBranch.json().error, /^A Codex session already runs on docs\. Stop it first/);
  const projectBranch = await post("", { branch: "main", provider: "CLAUDE" });
  assert.equal(projectBranch.statusCode, 400);
  assert.equal(projectBranch.json().error.message, "The project folder is on main.");
  assert.equal(memory.sessions.length, 3);

  // A folder that was removed comes back with its branch and under its old name.
  const [timer] = memory.sessions.splice(0, 1);
  assert.ok(timer);
  memory.sessions.push(timer);
  folders.clear();
  assert.equal((await resume()).statusCode, 200);
  assert.deepEqual(Array.from(folders), [["fix-timer", "fix/timer"]]);
  assert.equal(calls.at(-1)?.worktree, "fix-timer");

  await server.close();
});

test("an agent does not continue in the folder of another session", async () => {
  const { folders, runner } = createFolders();
  const { calls, memory, post, resume, server } = await startAgentServer([], undefined, runner);

  for (const branch of ["fix/a", "fix-a"]) {
    folders.clear();
    assert.equal((await post("", { branch, provider: "CLAUDE" })).statusCode, 201);
    memory.sessions.forEach((session) => (session.status = "STOPPED"));
  }

  assert.deepEqual(Array.from(folders), [["fix-a", "fix-a"]]);
  memory.sessions.reverse();

  const refused = await resume();
  assert.equal(refused.statusCode, 409);
  assert.match(refused.json().error, /is on fix-a now.* Switch it to fix\/a in the Git tab/);
  assert.equal(calls.length, 2);

  // An agent can switch to a branch of its own.
  folders.set("fix-a", "fix/a-again");
  assert.equal((await resume()).statusCode, 200);
  assert.equal(calls.at(-1)?.worktree, "fix-a");

  await server.close();
});

test("a folder that was made for an agent goes when the agent does not start", async () => {
  const { folders, removed, runner } = createFolders();
  const { memory, post, server } = await startAgentServer([], undefined, {
    ...runner,
    async startAgentSession() {
      return { error: { code: "AGENT_CLI_NOT_FOUND", message: "Not installed." } };
    }
  });
  folders.set("used", "used");

  assert.equal((await post("", { branch: "new", provider: "CLAUDE" })).statusCode, 502);
  assert.equal((await post("", { branch: "used", provider: "CLAUDE" })).statusCode, 502);
  assert.deepEqual(removed, [{ containerId: "container_1", force: true, worktree: "new" }]);
  assert.deepEqual(
    memory.sessions.map(({ status }) => status),
    ["ERROR", "ERROR"]
  );

  await server.close();
});

test("a session start with wrong details is refused before anything happens", async () => {
  const { calls, memory, post, server } = await startAgentServer([]);

  for (const [payload, error] of [
    [{}, /^Provider must be/],
    [{ provider: "CLAUDE", branch: "a b" }, /branch name/],
    [{ provider: "CLAUDE", branch: 5 }, /branch name/],
    [{ provider: "CLAUDE", prompt: "x".repeat(20_001) }, /20,000 characters/],
    [{ provider: "CLAUDE", title: "two\nlines" }, /one line/],
    [{ provider: "CLAUDE", issueNumber: 1.5 }, /number of an issue/],
    [{ provider: "CLAUDE", issueNumber: 3_000_000_000 }, /number of an issue/]
  ] as const) {
    const response = await post("", payload);
    assert.equal(response.statusCode, 400);
    assert.match(response.json().error, error);
  }

  assert.equal(calls.length, 0);
  assert.equal(memory.sessions.length, 0);
  await server.close();
});

test("the list tells what each agent does, and corrects sessions that are gone", async () => {
  const asked: string[] = [];
  const { get, memory, post, server } = await startAgentServer([], undefined, {
    ...createFolders().runner,
    async getAgentActivities({ workspaceId }) {
      assert.equal(workspaceId, "workspace_1");
      return { activities: { session_1: "ASKING" } };
    },
    async getAgentSessionStatus({ agentSessionId }) {
      asked.push(agentSessionId);
      return { status: "STOPPED" };
    }
  });
  await post("", { branch: "one", provider: "CLAUDE" });
  await post("", { branch: "two", provider: "CLAUDE" });

  const states = async () =>
    (await get())
      .json()
      .agentSessions.map(({ activity, id, status }: Record<string, string>) => [
        id,
        status,
        activity
      ])
      .sort();

  assert.deepEqual(await states(), [
    ["session_1", "RUNNING", "ASKING"],
    ["session_2", "STOPPED", null]
  ]);
  assert.ok(memory.sessions[1]?.endedAt);
  await states();
  // Once it is corrected, nobody asks for it again.
  assert.deepEqual(asked, ["session_2"]);

  await server.close();
});

test("the conversation, prompts and answers go through the runner", async () => {
  const requests: unknown[] = [];
  const question = {
    error: { code: "AGENT_QUESTION_OPEN" as const, message: "The agent is asking a question." }
  };
  let isAsking = false;
  const { get, memory, post, server } = await startAgentServer([], undefined, {
    async answerAgent(request) {
      requests.push(request);
      return { status: "SENT" };
    },
    async readAgentChat(request) {
      requests.push(request);
      return {
        activity: "WAITING",
        cursor: "conversation:10",
        entries: [],
        question: null,
        reset: false,
        truncated: false
      };
    },
    async sendAgentPrompt(request) {
      requests.push(request);
      return isAsking ? question : { status: "SENT" };
    }
  });
  await post("", { provider: "CLAUDE" });
  const providerSessionId = memory.sessions[0]?.providerSessionId;

  const messages = await get("/session_1/messages?cursor=conversation%3A5");
  assert.equal(messages.json().cursor, "conversation:10");
  assert.equal((await post("/session_1/prompt", { prompt: " Show minutes " })).statusCode, 200);
  assert.equal((await post("/session_1/prompt", { prompt: "Now the tests" })).statusCode, 200);
  assert.equal(
    (await post("/session_1/answer", { option: 1, questionId: "q1" })).statusCode,
    200
  );
  assert.deepEqual(requests, [
    {
      agentSessionId: "session_1",
      containerId: "container_1",
      cursor: "conversation:5",
      provider: "CLAUDE",
      providerSessionId
    },
    { agentSessionId: "session_1", prompt: "Show minutes" },
    { agentSessionId: "session_1", prompt: "Now the tests" },
    { agentSessionId: "session_1", option: 1, questionId: "q1", text: null }
  ]);
  // The first task names a session that started without one.
  assert.equal(memory.sessions[0]?.title, "Show minutes");

  isAsking = true;
  const refused = await post("/session_1/prompt", { prompt: "Go on" });
  assert.equal(refused.statusCode, 409);
  assert.deepEqual(refused.json(), question);

  const sent = requests.length;
  for (const [path, payload] of [
    ["/session_1/prompt", { prompt: " " }],
    ["/session_1/prompt", undefined],
    ["/session_1/answer", { option: -1, questionId: "q1" }],
    ["/session_1/answer", { option: 1 }],
    ["/session_1/answer", { option: 1, questionId: "q1", text: 5 }]
  ] as const) {
    assert.equal((await post(path, payload)).statusCode, 400);
  }
  for (const path of ["prompt", "answer"]) {
    const payload = { option: 1, prompt: "Hi", questionId: "q1" };
    assert.equal((await post(`/session_9/${path}`, payload)).statusCode, 404);
  }
  assert.equal((await get("/session_9/messages")).statusCode, 404);
  assert.equal(requests.length, sent);

  await server.close();
});

test("sessions of another user cannot be read or used", async () => {
  const { server } = await startAgentServer([]);

  for (const [method, path] of [
    ["GET", ""],
    ["GET", "/session_1/messages"],
    ["POST", "/session_1/prompt"],
    ["POST", "/session_1/answer"]
  ] as const) {
    const url = `/workspaces/workspace_2/agent-sessions${path}`;
    const payload = method === "POST" ? { option: 0, prompt: "Hi", questionId: "q" } : undefined;
    const headers = { cookie: await authCookieFor("user_1") };

    assert.equal((await server.inject({ headers, method, payload, url })).statusCode, 404);
    assert.equal((await server.inject({ method, payload, url })).statusCode, 401);
  }

  await server.close();
});
