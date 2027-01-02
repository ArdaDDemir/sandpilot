import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import WebSocket, { WebSocketServer } from "ws";
import { createApiServer } from "./server.js";
import type {
  AuditEventRecord,
  AuditEventStore,
  CreateAuditEventInput
} from "./audit-events/types.js";
import { createSessionToken, sessionCookieName } from "./auth/session.js";
import type { AuthUserRecord } from "./auth/types.js";
import { encryptProviderCredential } from "./providers/credentials.js";
import type { ProviderAccountStore } from "./providers/types.js";
import type { RunnerClient } from "./runner/client.js";
import type { WorkspaceRecord, WorkspaceStore } from "./workspaces/types.js";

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
  const workspaces: WorkspaceRecord[] = [];
  const systemEvents: Array<{ data: string; workspaceId: string }> = [];

  const workspaceStore: WorkspaceStore = {
    async create(input) {
      const workspace: WorkspaceRecord = {
        id: `workspace_${workspaces.length + 1}`,
        userId: input.userId,
        name: input.name,
        repoUrl: input.repoUrl,
        defaultBranch: null,
        containerId: null,
        volumeName: null,
        status: "CREATING",
        createdAt: new Date(),
        updatedAt: new Date()
      };
      workspaces.push(workspace);
      return workspace;
    },
    async findForUser(userId, workspaceId) {
      return (
        workspaces.find(
          (workspace) => workspace.userId === userId && workspace.id === workspaceId
        ) ?? null
      );
    },
    async delete(workspaceId) {
      const index = workspaces.findIndex((workspace) => workspace.id === workspaceId);

      if (index === -1) {
        return null;
      }

      return workspaces.splice(index, 1)[0] ?? null;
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
    async recordSystemEvent(workspaceId, data) {
      systemEvents.push({
        data,
        workspaceId
      });
    },
    async updateAfterCreate(workspaceId, data) {
      const workspace = workspaces.find((item) => item.id === workspaceId);
      if (!workspace) {
        throw new Error("Workspace not found");
      }
      workspace.containerId = data.containerId;
      workspace.defaultBranch = data.defaultBranch;
      workspace.volumeName = data.volumeName;
      workspace.status = data.status;
      workspace.updatedAt = new Date();
      return workspace;
    },
    async updateStatus(workspaceId, status) {
      const workspace = workspaces.find((item) => item.id === workspaceId);
      if (!workspace) {
        throw new Error("Workspace not found");
      }
      workspace.status = status;
      workspace.updatedAt = new Date();
      return workspace;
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
    workspaceStore,
    systemEvents,
    workspaces,
    userStore: {
      async createUser(): Promise<AuthUserRecord> {
        throw new Error("createUser is not used in workspace tests");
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

const runnerClient: RunnerClient = {
  async createWorkspace(request) {
    return {
      containerId: `container_${request.workspaceId}`,
      defaultBranch: request.repoUrl ? "main" : null,
      status: "RUNNING",
      volumeName: `sandpilot_vol_${request.workspaceId}`,
      workspaceId: request.workspaceId
    };
  },
  async getHealth() {
    throw new Error("Runner health is not used in workspace tests");
  },
  async startWorkspace() {
    return {
      status: "RUNNING"
    };
  },
  async stopWorkspace() {
    return {
      status: "STOPPED"
    };
  },
  async execWorkspaceCommand(request) {
    return {
      exitCode: 0,
      stderr: "",
      stdout: `ran ${request.argv.join(" ")} in ${request.containerId}`
    };
  },
  async deleteWorkspace() {
    return {
      containerRemoved: true,
      volumeRemoved: true
    };
  }
};

test("workspace endpoints require authentication", async () => {
  const memory = createMemoryStores();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces"
  });

  assert.equal(response.statusCode, 401);
  assert.equal(response.json().error, "Authentication required");

  await server.close();
});

test("authenticated users can create and list their own workspaces", async () => {
  const memory = createMemoryStores();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const createResponse = await server.inject({
    method: "POST",
    url: "/workspaces",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      name: "Sandpilot Core",
      repoUrl: "https://github.com/example/sandpilot.git"
    }
  });

  assert.equal(createResponse.statusCode, 201);
  assert.equal(createResponse.json().workspace.name, "Sandpilot Core");
  assert.equal(createResponse.json().workspace.status, "RUNNING");
  assert.equal(createResponse.json().workspace.defaultBranch, "main");
  assert.equal(memory.workspaces[0]?.containerId, "container_workspace_1");
  assert.equal(memory.workspaces[0]?.defaultBranch, "main");
  assert.deepEqual(memory.systemEvents, [
    {
      data: "Workspace container created",
      workspaceId: "workspace_1"
    },
    {
      data: "Repository cloned into /workspace",
      workspaceId: "workspace_1"
    },
    {
      data: "Detected default branch: main",
      workspaceId: "workspace_1"
    }
  ]);
  assert.deepEqual(memory.auditEvents, [
    {
      userId: "user_1",
      workspaceId: "workspace_1",
      action: "workspace.created",
      subjectType: "workspace",
      subjectId: "workspace_1",
      metadata: {
        repoUrl: "https://github.com/example/sandpilot.git"
      }
    }
  ]);

  const listResponse = await server.inject({
    method: "GET",
    url: "/workspaces",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(listResponse.statusCode, 200);
  assert.equal(listResponse.json().workspaces.length, 1);

  await server.close();
});

test("workspace creation passes connected GitHub credentials for GitHub HTTPS clones", async () => {
  const memory = createMemoryStores();
  let runnerPayload: unknown = null;
  const unused = async (): Promise<never> => {
    throw new Error("not used");
  };
  const credentialProviderStore: ProviderAccountStore = {
    async listForUser() {
      return [
        {
          authMode: "API_KEY",
          createdAt: new Date(),
          displayName: "sandpilot-user",
          hasCredential: true,
          id: "account_1",
          label: null,
          lastVerifiedAt: null,
          loginId: "account_1",
          provider: "GITHUB",
          status: "CONNECTED",
          updatedAt: new Date(),
          userId: "user_1"
        }
      ];
    },
    async getCredential(userId, accountId) {
      assert.equal(userId, "user_1");
      assert.equal(accountId, "account_1");
      return {
        encryptedBlob: encryptProviderCredential("github_pat_test", config.authSecret),
        storageMode: "DB_ENCRYPTED"
      };
    },
    create: unused,
    remove: unused,
    update: unused
  };
  const capturingRunnerClient: RunnerClient = {
    ...runnerClient,
    async createWorkspace(request) {
      runnerPayload = request;
      return runnerClient.createWorkspace!(request);
    }
  };
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    providerStore: credentialProviderStore,
    runnerClient: capturingRunnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      name: "Private GitHub repo",
      repoUrl: "https://github.com/example/private.git"
    }
  });

  assert.equal(response.statusCode, 201);
  assert.deepEqual(runnerPayload, {
    allowedHosts: null,
    gitAuthHeader: `Authorization: Basic ${Buffer.from("x-access-token:github_pat_test").toString("base64")}`,
    repoUrl: "https://github.com/example/private.git",
    userId: "user_1",
    workspaceId: "workspace_1"
  });

  await server.close();
});

test("workspace access is scoped to the current user", async () => {
  const memory = createMemoryStores();
  memory.workspaces.push({
    id: "workspace_1",
    userId: "user_2",
    name: "Other workspace",
    repoUrl: null,
    defaultBranch: null,
    containerId: "container_1",
    volumeName: "sandpilot_vol_workspace_1",
    status: "RUNNING",
    createdAt: new Date(),
    updatedAt: new Date()
  });
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/stop",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 404);
  assert.equal(memory.workspaces[0]?.status, "RUNNING");

  const deleteResponse = await server.inject({
    method: "DELETE",
    url: "/workspaces/workspace_1",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(deleteResponse.statusCode, 404);
  assert.equal(memory.workspaces.length, 1);

  await server.close();
});

test("authenticated users can delete their own workspace and remove it from the store", async () => {
  const memory = createMemoryStores();
  memory.workspaces.push({
    id: "workspace_1",
    userId: "user_1",
    name: "Owned workspace",
    repoUrl: null,
    defaultBranch: null,
    containerId: "container_1",
    volumeName: "sandpilot_vol_workspace_1",
    status: "RUNNING",
    createdAt: new Date(),
    updatedAt: new Date()
  });
  let runnerPayload: unknown = null;
  const deleteRunnerClient: RunnerClient = {
    ...runnerClient,
    async deleteWorkspace(request) {
      runnerPayload = request;
      return {
        containerRemoved: true,
        volumeRemoved: true
      };
    }
  };
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient: deleteRunnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "DELETE",
    url: "/workspaces/workspace_1",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    deleted: true,
    cleanup: {
      containerRemoved: true,
      volumeRemoved: true
    }
  });
  assert.deepEqual(runnerPayload, {
    removeVolume: true,
    volumeName: "sandpilot_vol_workspace_1",
    workspaceId: "workspace_1"
  });
  assert.equal(memory.workspaces.length, 0);
  assert.deepEqual(memory.auditEvents, [
    {
      userId: "user_1",
      workspaceId: null,
      action: "workspace.deleted",
      subjectType: "workspace",
      subjectId: "workspace_1",
      metadata: null
    }
  ]);

  await server.close();
});

test("workspace delete returns typed cleanup errors and keeps the database row", async () => {
  const memory = createMemoryStores();
  memory.workspaces.push({
    id: "workspace_1",
    userId: "user_1",
    name: "Owned workspace",
    repoUrl: null,
    defaultBranch: null,
    containerId: "container_1",
    volumeName: "sandpilot_vol_workspace_1",
    status: "RUNNING",
    createdAt: new Date(),
    updatedAt: new Date()
  });
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient: {
      ...runnerClient,
      async deleteWorkspace() {
        return {
          error: {
            code: "WORKSPACE_DELETE_FAILED",
            message: "Volume removal failed"
          }
        };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "DELETE",
    url: "/workspaces/workspace_1",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 502);
  assert.equal(response.json().error.code, "WORKSPACE_DELETE_FAILED");
  assert.equal(memory.workspaces.length, 1);

  await server.close();
});

test("workspace delete is allowed by CORS preflight", async () => {
  const memory = createMemoryStores();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "OPTIONS",
    url: "/workspaces/workspace_1",
    headers: {
      "access-control-request-method": "DELETE",
      origin: "http://localhost:3000"
    }
  });

  assert.equal(response.statusCode, 204);
  assert.match(response.headers["access-control-allow-methods"] as string, /DELETE/);
  assert.match(response.headers["access-control-allow-methods"] as string, /PUT/);

  await server.close();
});

test("workspace creation rejects dangerous repository URLs before calling runner", async () => {
  const memory = createMemoryStores();
  let runnerCalled = false;
  const rejectingRunnerClient: RunnerClient = {
    async createWorkspace() {
      runnerCalled = true;
      throw new Error("Runner should not be called");
    },
    async getHealth() {
      throw new Error("Runner health is not used in workspace tests");
    }
  };
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient: rejectingRunnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      name: "Bad repo",
      repoUrl: "https://github.com/example/repo.git;rm -rf /"
    }
  });

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, "Repository URL is not allowed");
  assert.equal(runnerCalled, false);
  assert.equal(memory.workspaces.length, 0);

  await server.close();
});

test("workspace start and stop persist status changes", async () => {
  const memory = createMemoryStores();
  memory.workspaces.push({
    id: "workspace_1",
    userId: "user_1",
    name: "Owned workspace",
    repoUrl: null,
    defaultBranch: null,
    containerId: "container_1",
    volumeName: "sandpilot_vol_workspace_1",
    status: "STOPPED",
    createdAt: new Date(),
    updatedAt: new Date()
  });
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const startResponse = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/start",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(startResponse.statusCode, 200);
  assert.equal(startResponse.json().workspace.status, "RUNNING");

  const stopResponse = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/stop",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(stopResponse.statusCode, 200);
  assert.equal(stopResponse.json().workspace.status, "STOPPED");
  assert.deepEqual(memory.auditEvents, [
    {
      userId: "user_1",
      workspaceId: "workspace_1",
      action: "workspace.started",
      subjectType: "workspace",
      subjectId: "workspace_1",
      metadata: null
    },
    {
      userId: "user_1",
      workspaceId: "workspace_1",
      action: "workspace.stopped",
      subjectType: "workspace",
      subjectId: "workspace_1",
      metadata: null
    }
  ]);

  await server.close();
});

test("workspace detail reconciles stale database status with runner inspect", async () => {
  const memory = createMemoryStores();
  memory.workspaces.push({
    id: "workspace_1",
    userId: "user_1",
    name: "Owned workspace",
    repoUrl: null,
    defaultBranch: null,
    containerId: "container_1",
    volumeName: "sandpilot_vol_workspace_1",
    status: "RUNNING",
    createdAt: new Date(),
    updatedAt: new Date()
  });
  const server = await createApiServer({
    config,
    runnerClient: {
      ...runnerClient,
      async inspectWorkspace(request) {
        assert.deepEqual(request, {
          containerId: "container_1"
        });
        return {
          containerId: "container_1",
          status: "STOPPED"
        };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().workspace.status, "STOPPED");
  assert.equal(memory.workspaces[0]?.status, "STOPPED");

  await server.close();
});

test("workspace detail marks missing Docker containers as error", async () => {
  const memory = createMemoryStores();
  memory.workspaces.push({
    id: "workspace_1",
    userId: "user_1",
    name: "Owned workspace",
    repoUrl: null,
    defaultBranch: null,
    containerId: "container_1",
    volumeName: "sandpilot_vol_workspace_1",
    status: "RUNNING",
    createdAt: new Date(),
    updatedAt: new Date()
  });
  const server = await createApiServer({
    config,
    runnerClient: {
      ...runnerClient,
      async inspectWorkspace() {
        return {
          error: {
            code: "DOCKER_CONTAINER_NOT_FOUND",
            message: "Workspace container was not found"
          }
        };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().workspace.status, "ERROR");
  assert.equal(memory.workspaces[0]?.status, "ERROR");

  await server.close();
});

test("workspace exec requires workspace ownership and proxies argv to runner", async () => {
  const memory = createMemoryStores();
  memory.workspaces.push({
    id: "workspace_1",
    userId: "user_1",
    name: "Owned workspace",
    repoUrl: null,
    defaultBranch: null,
    containerId: "container_1",
    volumeName: "sandpilot_vol_workspace_1",
    status: "RUNNING",
    createdAt: new Date(),
    updatedAt: new Date()
  });
  let runnerPayload: { argv: string[]; containerId: string } | null = null;
  const execRunnerClient: RunnerClient = {
    ...runnerClient,
    async execWorkspaceCommand(request) {
      runnerPayload = request;
      return {
        exitCode: 0,
        stderr: "",
        stdout: "agent\n"
      };
    }
  };
  const server = await createApiServer({
    config,
    runnerClient: execRunnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/exec",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      argv: ["whoami"]
    }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    exitCode: 0,
    stderr: "",
    stdout: "agent\n"
  });
  assert.deepEqual(runnerPayload, {
    argv: ["whoami"],
    containerId: "container_1"
  });

  await server.close();
});

test("workspace exec rejects unauthenticated users, other owners, and bad argv", async () => {
  const memory = createMemoryStores();
  memory.workspaces.push({
    id: "workspace_1",
    userId: "user_2",
    name: "Other workspace",
    repoUrl: null,
    defaultBranch: null,
    containerId: "container_1",
    volumeName: "sandpilot_vol_workspace_1",
    status: "RUNNING",
    createdAt: new Date(),
    updatedAt: new Date()
  });
  const server = await createApiServer({
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const unauthenticated = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/exec",
    payload: {
      argv: ["whoami"]
    }
  });
  assert.equal(unauthenticated.statusCode, 401);

  const otherOwner = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/exec",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      argv: ["whoami"]
    }
  });
  assert.equal(otherOwner.statusCode, 404);

  const badArgv = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/exec",
    headers: {
      cookie: await authCookieFor("user_2")
    },
    payload: {
      argv: ["bash", "-lc", "cat /etc/passwd"]
    }
  });
  assert.equal(badArgv.statusCode, 400);
  assert.equal(badArgv.json().error, "Command is not allowed");

  await server.close();
});

test("the allowed hosts of a workspace are read and changed by its owner only", async () => {
  const memory = createMemoryStores();
  const requests: unknown[] = [];
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient: {
      ...runnerClient,
      async changeWorkspaceNetwork(request) {
        requests.push(request);
        return { allowedHosts: request.allowedHosts, blockedHosts: [], isLimited: true };
      },
      async createWorkspace(request) {
        requests.push(request.allowedHosts);
        return runnerClient.createWorkspace!(request);
      },
      async getWorkspaceNetwork() {
        return { allowedHosts: ["default"], blockedHosts: ["cdn.test"], isLimited: true };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  const send = async (
    method: "GET" | "POST" | "PUT",
    url: string,
    payload?: object,
    userId = "user_1"
  ) =>
    server.inject({ headers: { cookie: await authCookieFor(userId) }, method, payload, url });

  const created = await send("POST", "/workspaces", {
    allowedHosts: ["default", "Example.com"],
    name: "Limited"
  });
  assert.equal(created.statusCode, 201);
  assert.equal(
    (await send("POST", "/workspaces", { allowedHosts: [], name: "Limited" })).statusCode,
    400
  );

  const url = `/workspaces/${created.json().workspace.id}/network`;
  assert.deepEqual((await send("GET", url)).json().blockedHosts, ["cdn.test"]);
  assert.equal((await send("PUT", url, { allowedHosts: ["cdn.test"] })).statusCode, 200);
  assert.deepEqual(requests, [
    ["default", "example.com"],
    { allowedHosts: ["cdn.test"], containerId: created.json().workspace.containerId }
  ]);
  assert.deepEqual(memory.auditEvents.at(-1)?.metadata, { allowedHosts: "cdn.test" });

  assert.equal((await send("PUT", url, { allowedHosts: ["a/b"] })).statusCode, 400);
  assert.equal((await send("PUT", url)).statusCode, 400);
  assert.equal((await send("GET", url, undefined, "user_2")).statusCode, 404);
  assert.equal(
    (await send("PUT", url, { allowedHosts: ["cdn.test"] }, "user_2")).statusCode,
    404
  );
  assert.equal(requests.length, 2);
  await server.close();
});

test("workspace terminal websocket rejects another user's workspace", async () => {
  const memory = createMemoryStores();
  memory.workspaces.push({
    id: "workspace_1",
    userId: "user_2",
    name: "Other workspace",
    repoUrl: null,
    defaultBranch: null,
    containerId: "container_1",
    volumeName: "sandpilot_vol_workspace_1",
    status: "RUNNING",
    createdAt: new Date(),
    updatedAt: new Date()
  });
  const server = await createApiServer({
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  await server.listen({ port: 0 });
  const address = server.server.address();

  if (!address || typeof address === "string") {
    throw new Error("Expected server address");
  }

  const cookie = await authCookieFor("user_1");
  const close = await new Promise<{ code: number; reason: string }>((resolve) => {
    const socket = new WebSocket(
      `ws://127.0.0.1:${address.port}/workspaces/workspace_1/terminal`,
      {
        headers: {
          cookie
        }
      }
    );
    socket.on("close", (code, reason) => {
      resolve({
        code,
        reason: reason.toString()
      });
    });
  });

  assert.equal(close.code, 1008);
  assert.equal(close.reason, "Workspace not found");

  await server.close();
});

test("a terminal takes no more input after the logout", { timeout: 10_000 }, async (context) => {
  const memory = createMemoryStores();
  memory.workspaces.push({
    id: "workspace_1",
    userId: "user_1",
    name: "Owned workspace",
    repoUrl: null,
    defaultBranch: null,
    containerId: "container_1",
    volumeName: "sandpilot_vol_workspace_1",
    status: "RUNNING",
    createdAt: new Date(),
    updatedAt: new Date()
  });
  const received: string[] = [];
  const runner = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(runner, "listening");
  runner.on("connection", (terminal) => {
    terminal.on("message", (message) => received.push(message.toString()));
    terminal.send("ready");
  });
  const server = await createApiServer({
    config: {
      ...config,
      runnerUrl: `http://127.0.0.1:${(runner.address() as AddressInfo).port}`
    },
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  await server.listen({ port: 0 });
  const { port } = server.server.address() as AddressInfo;
  const cookie = await authCookieFor("user_1");
  const client = new WebSocket(`ws://127.0.0.1:${port}/workspaces/workspace_1/terminal`, {
    headers: { cookie }
  });
  context.after(async () => {
    client.terminate();
    runner.close();
    await server.close();
  });

  await once(client, "message");
  client.send("before");

  while (!received.includes("before")) {
    await setTimeout(5);
  }

  // This client never sees the close frame, so it does not answer it.
  client.pause();
  await server.inject({ headers: { cookie }, method: "POST", url: "/auth/logout" });
  client.send("after");
  await setTimeout(100);

  assert.deepEqual(received, ["before"]);
});

test("workspace terminal websocket rejects unauthenticated users", async () => {
  const memory = createMemoryStores();
  memory.workspaces.push({
    id: "workspace_1",
    userId: "user_1",
    name: "Owned workspace",
    repoUrl: null,
    defaultBranch: null,
    containerId: "container_1",
    volumeName: "sandpilot_vol_workspace_1",
    status: "RUNNING",
    createdAt: new Date(),
    updatedAt: new Date()
  });
  const server = await createApiServer({
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  await server.listen({ port: 0 });
  const address = server.server.address();

  if (!address || typeof address === "string") {
    throw new Error("Expected server address");
  }

  const close = await new Promise<{ code: number; reason: string }>((resolve) => {
    const socket = new WebSocket(
      `ws://127.0.0.1:${address.port}/workspaces/workspace_1/terminal`
    );
    socket.on("close", (code, reason) => {
      resolve({
        code,
        reason: reason.toString()
      });
    });
  });

  assert.equal(close.code, 1008);
  assert.equal(close.reason, "Authentication required");

  await server.close();
});
