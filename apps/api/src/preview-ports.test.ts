import { sendsFetchMetadata } from "./preview-ports/routes.js";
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
import type { PreviewPortRecord, PreviewPortStore } from "./preview-ports/types.js";
import type { RunnerClient } from "./runner/client.js";
import type { WorkspaceRecord, WorkspaceStore } from "./workspaces/types.js";

const config = {
  apiPort: 4000,
  authSecret: "test-secret-with-at-least-32-characters",
  corsOrigin: "http://localhost:3000",
  databaseUrl: "postgresql://example",
  previewBaseDomain: null,
  publicApiUrl: "http://localhost:4000",
  runnerPort: 4001,
  runnerUrl: "http://localhost:4001",
  sandpilotSecretsDir: ".sandpilot/test-secrets",
  workspaceImage: "sandpilot-workspace:test"
};

const now = () => new Date();

const authCookieFor = async (userId: string) => {
  const token = await createSessionToken(userId, config.authSecret);
  return `${sessionCookieName}=${token}`;
};

const createMemory = () => {
  const auditEvents: CreateAuditEventInput[] = [];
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
  const previewPorts: PreviewPortRecord[] = [];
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
    async listForUser() {
      throw new Error("not used");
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
  const previewPortStore: PreviewPortStore = {
    async create(input) {
      const existing = previewPorts.find(
        (port) =>
          port.workspaceId === input.workspaceId &&
          port.internalPort === input.internalPort
      );

      if (existing) {
        existing.hostname = input.hostname;
        existing.status = input.status;
        existing.updatedAt = now();
        return existing;
      }

      const previewPort: PreviewPortRecord = {
        id: `preview_${previewPorts.length + 1}`,
        workspaceId: input.workspaceId,
        internalPort: input.internalPort,
        hostname: input.hostname,
        status: input.status,
        createdAt: now(),
        updatedAt: now()
      };
      previewPorts.push(previewPort);
      return previewPort;
    },
    async deleteForWorkspace(workspaceId, previewPortId) {
      const index = previewPorts.findIndex(
        (port) => port.workspaceId === workspaceId && port.id === previewPortId
      );

      if (index === -1) {
        return null;
      }

      return previewPorts.splice(index, 1)[0] ?? null;
    },
    async findForUser(userId, previewPortId) {
      const previewPort = previewPorts.find((port) => port.id === previewPortId);
      const workspace = previewPort
        ? workspaces.find((item) => item.id === previewPort.workspaceId)
        : null;

      if (!previewPort || !workspace || workspace.userId !== userId) {
        return null;
      }

      return {
        ...previewPort,
        containerId: workspace.containerId
      };
    },
    async listForWorkspace(workspaceId) {
      return previewPorts.filter((port) => port.workspaceId === workspaceId);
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
        createdAt: now()
      };
    },
    async listForWorkspace() {
      throw new Error("not used");
    }
  };

  return {
    auditEventStore,
    auditEvents,
    previewPortStore,
    previewPorts,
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

const runnerClient: RunnerClient = {
  async getHealth() {
    throw new Error("not used");
  },
  async listWorkspacePorts(request) {
    assert.equal(request.containerId, "container_1");

    return { ports: [{ port: 5173, program: "vite", worktree: "fix-timer" }] };
  },
  async verifyWorkspacePreviewPort(request) {
    assert.equal(request.containerId, "container_1");
    assert.equal(request.internalPort, 3000);

    return {
      internalPort: request.internalPort,
      status: "RUNNING"
    };
  }
};

test("preview port routes require authentication", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    previewPortStore: memory.previewPortStore,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/preview-ports"
  });

  assert.equal(response.statusCode, 401);

  await server.close();
});

test("preview port routes are scoped to workspace owner", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    config,
    previewPortStore: memory.previewPortStore,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_2/preview-ports",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      internalPort: 3000
    }
  });

  assert.equal(response.statusCode, 404);

  await server.close();
});

test("authenticated users can create, list, and remove preview ports", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    previewPortStore: memory.previewPortStore,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  const headers = {
    cookie: await authCookieFor("user_1")
  };

  const create = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/preview-ports",
    headers,
    payload: {
      internalPort: 3000
    }
  });
  assert.equal(create.statusCode, 201);
  assert.equal(create.json().previewPort.internalPort, 3000);
  assert.equal(create.json().previewPort.status, "RUNNING");
  assert.equal(create.json().previewPort.previewUrl, "http://localhost:4000/previews/preview_1/");

  const list = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/preview-ports",
    headers
  });
  assert.equal(list.statusCode, 200);
  assert.equal(list.json().previewPorts.length, 1);

  const running = await server.inject({ headers, url: "/workspaces/workspace_1/listening-ports" });
  assert.deepEqual(running.json(), {
    ports: [{ port: 5173, program: "vite", worktree: "fix-timer" }]
  });
  assert.equal(
    (await server.inject({ headers, url: "/workspaces/workspace_2/listening-ports" })).statusCode,
    404
  );

  const remove = await server.inject({
    method: "DELETE",
    url: "/workspaces/workspace_1/preview-ports/preview_1",
    headers
  });
  assert.equal(remove.statusCode, 204);
  assert.equal(memory.previewPorts.length, 0);
  assert.deepEqual(memory.auditEvents, [
    {
      userId: "user_1",
      workspaceId: "workspace_1",
      action: "workspace.preview_exposed",
      subjectType: "preview_port",
      subjectId: "preview_1",
      metadata: {
        internalPort: 3000
      }
    },
    {
      userId: "user_1",
      workspaceId: "workspace_1",
      action: "workspace.preview_removed",
      subjectType: "preview_port",
      subjectId: "preview_1",
      metadata: {
        internalPort: 3000
      }
    }
  ]);

  await server.close();
});

test("previews cannot set headers that affect the whole API origin", async () => {
  const memory = createMemory();
  let requestedPath = "";
  let responseHeaders: Record<string, string | string[]> = {};
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    previewPortStore: memory.previewPortStore,
    runnerClient: {
      ...runnerClient,
      async proxyWorkspacePreview(input) {
        requestedPath = input.path;
        return {
          bodyBase64: Buffer.from("ok").toString("base64"),
          headers: responseHeaders,
          statusCode: 200
        };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  const headers = { cookie: await authCookieFor("user_1") };
  await server.inject({
    headers,
    method: "POST",
    payload: { internalPort: 3000 },
    url: "/workspaces/workspace_1/preview-ports"
  });
  const fetchPreview = async (next: Record<string, string | string[]>) => {
    responseHeaders = next;
    return (await server.inject({ headers, url: "/previews/preview_1/" })).headers;
  };

  const hostile = await fetchPreview({
    "clear-site-data": "*",
    "content-type": "text/html",
    "service-worker-allowed": "/",
    "set-cookie": `${sessionCookieName}=attacker; Path=/`
  });
  assert.equal(hostile["content-type"], "text/html");
  assert.equal(hostile["set-cookie"], undefined);
  assert.equal(hostile["clear-site-data"], undefined);
  assert.equal(hostile["service-worker-allowed"], undefined);

  const ordinary = await fetchPreview({
    "set-cookie": ["theme=dark", "csrf=1", `${sessionCookieName}=attacker`]
  });
  assert.deepEqual(ordinary["set-cookie"], ["theme=dark", "csrf=1"]);
  assert.equal(ordinary["content-security-policy"], undefined);

  await server.inject({ headers, url: "/previews/preview_1/a%2Fb%20c?next=/x?y" });
  assert.equal(requestedPath, "/a%2Fb%20c?next=/x?y");

  await server.close();
});

test("previews are sandboxed where browsers send no fetch metadata", () => {
  assert.equal(sendsFetchMetadata("http://localhost:4000"), true);
  assert.equal(sendsFetchMetadata("http://127.0.0.1:4000"), true);
  assert.equal(sendsFetchMetadata("https://api.example.com"), true);
  assert.equal(sendsFetchMetadata("http://192.168.1.20:4000"), false);
  assert.equal(sendsFetchMetadata("http://127.0.0.1.example.com"), false);
});

test("preview port creation rejects invalid ports before calling runner", async () => {
  const memory = createMemory();
  let runnerCalled = false;
  const server = await createApiServer({
    config,
    previewPortStore: memory.previewPortStore,
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async verifyWorkspacePreviewPort() {
        runnerCalled = true;
        throw new Error("runner should not be called");
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/preview-ports",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      internalPort: 70000
    }
  });

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, "Preview port must be between 1 and 65535");
  assert.equal(runnerCalled, false);
  assert.equal(memory.previewPorts.length, 0);

  await server.close();
});

test("preview port creation persists ERROR status when no process is listening", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    config,
    previewPortStore: memory.previewPortStore,
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async verifyWorkspacePreviewPort() {
        return {
          internalPort: 3000,
          message: "No process is listening on port 3000 inside the workspace",
          status: "ERROR"
        };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/preview-ports",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      internalPort: 3000
    }
  });

  assert.equal(response.statusCode, 201);
  assert.equal(response.json().previewPort.status, "ERROR");
  assert.equal(memory.previewPorts[0]?.status, "ERROR");

  await server.close();
});
