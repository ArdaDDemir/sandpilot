import assert from "node:assert/strict";
import { test } from "node:test";
import { createApiServer } from "./server.js";
import { createSessionToken, sessionCookieName } from "./auth/session.js";
import type { AuthUserRecord } from "./auth/types.js";
import type { AuditEventRecord, AuditEventStore } from "./audit-events/types.js";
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

const authCookieFor = async (userId: string) => {
  const token = await createSessionToken(userId, config.authSecret);
  return `${sessionCookieName}=${token}`;
};

const createMemory = () => {
  const users: AuthUserRecord[] = [
    {
      id: "user_1",
      email: "admin@sandpilot.local",
      name: "Admin",
      passwordHash: "hash",
      createdAt: new Date("2026-05-03T10:00:00.000Z"),
      updatedAt: new Date("2026-05-03T10:00:00.000Z")
    },
    {
      id: "user_2",
      email: "second@sandpilot.local",
      name: "Second",
      passwordHash: "hash",
      createdAt: new Date("2026-05-03T10:00:00.000Z"),
      updatedAt: new Date("2026-05-03T10:00:00.000Z")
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
      createdAt: new Date("2026-05-03T10:00:00.000Z"),
      updatedAt: new Date("2026-05-03T10:00:00.000Z")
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
      createdAt: new Date("2026-05-03T10:00:00.000Z"),
      updatedAt: new Date("2026-05-03T10:00:00.000Z")
    }
  ];
  const auditEvents: AuditEventRecord[] = [
    {
      id: "audit_older",
      userId: "user_1",
      workspaceId: "workspace_1",
      action: "workspace.created",
      subjectType: "workspace",
      subjectId: "workspace_1",
      metadata: null,
      createdAt: new Date("2026-05-03T10:01:00.000Z")
    },
    {
      id: "audit_newer",
      userId: "user_1",
      workspaceId: "workspace_1",
      action: "workspace.file_saved",
      subjectType: "workspace_file",
      subjectId: "README.md",
      metadata: {
        path: "README.md",
        size: 7
      },
      createdAt: new Date("2026-05-03T10:02:00.000Z")
    },
    {
      id: "audit_other_user",
      userId: "user_2",
      workspaceId: "workspace_2",
      action: "workspace.created",
      subjectType: "workspace",
      subjectId: "workspace_2",
      metadata: null,
      createdAt: new Date("2026-05-03T10:03:00.000Z")
    }
  ];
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
  const auditEventStore: AuditEventStore = {
    async create() {
      throw new Error("not used");
    },
    async listForWorkspace(userId, workspaceId, limit) {
      return auditEvents
        .filter(
          (event) => event.userId === userId && event.workspaceId === workspaceId
        )
        .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
        .slice(0, limit);
    }
  };

  return {
    auditEventStore,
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

test("workspace audit events require authentication", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/audit-events"
  });

  assert.equal(response.statusCode, 401);

  await server.close();
});

test("workspace audit events are scoped to workspace owner", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_2/audit-events",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 404);

  await server.close();
});

test("workspace audit events return newest events first", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/audit-events",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(
    response.json().auditEvents.map((event: { id: string }) => event.id),
    ["audit_newer", "audit_older"]
  );
  assert.deepEqual(response.json().auditEvents[0].metadata, {
    path: "README.md",
    size: 7
  });
  assert.equal(
    response.json().auditEvents[0].createdAt,
    "2026-05-03T10:02:00.000Z"
  );

  await server.close();
});
