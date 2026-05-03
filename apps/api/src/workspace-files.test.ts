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
  async listWorkspaceFiles(request) {
    assert.equal(request.containerId, "container_1");
    return {
      path: request.path ?? "",
      entries: [
        {
          name: "README.md",
          path: "README.md",
          size: 12,
          type: "file"
        }
      ]
    };
  },
  async readWorkspaceFile() {
    return {
      path: "README.md",
      content: "hello world\n",
      size: 12
    };
  },
  async writeWorkspaceFile(request) {
    return {
      path: request.path,
      size: request.content.length
    };
  }
};

test("workspace file routes require authentication", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/files"
  });

  assert.equal(response.statusCode, 401);

  await server.close();
});

test("workspace file routes are scoped to workspace owner", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_2/files",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 404);

  await server.close();
});

test("workspace file routes list, read, and write through the runner", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  const headers = {
    cookie: await authCookieFor("user_1")
  };

  const list = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/files?path=",
    headers
  });
  assert.equal(list.statusCode, 200);
  assert.equal(list.json().entries[0].name, "README.md");

  const read = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/files/read?path=README.md",
    headers
  });
  assert.equal(read.statusCode, 200);
  assert.equal(read.json().content, "hello world\n");

  const write = await server.inject({
    method: "PUT",
    url: "/workspaces/workspace_1/files/write",
    headers,
    payload: {
      path: "README.md",
      content: "updated"
    }
  });
  assert.equal(write.statusCode, 200);
  assert.equal(write.json().size, 7);
  assert.deepEqual(memory.auditEvents, [
    {
      userId: "user_1",
      workspaceId: "workspace_1",
      action: "workspace.file_saved",
      subjectType: "workspace_file",
      subjectId: "README.md",
      metadata: {
        path: "README.md",
        size: 7
      }
    }
  ]);

  await server.close();
});

test("workspace file routes return typed runner errors", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    config,
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async readWorkspaceFile() {
        return {
          error: {
            code: "INVALID_FILE_PATH",
            message: "File path must stay inside /workspace"
          }
        };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/files/read?path=../secret",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "INVALID_FILE_PATH");

  await server.close();
});
