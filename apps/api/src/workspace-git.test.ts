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
import { encryptProviderCredential } from "./providers/credentials.js";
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
      repoUrl: "https://github.com/example/repo.git",
      defaultBranch: "main",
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
  async getWorkspaceGitDiff(request) {
    assert.equal(request.containerId, "container_1");
    assert.equal(request.path, "README.md");

    return {
      path: "README.md",
      diff: "diff --git a/README.md b/README.md\n"
    };
  },
  async getWorkspaceGitStatus(request) {
    assert.equal(request.containerId, "container_1");

    return {
      files: [
        {
          path: "README.md",
          status: "modified",
          staged: false,
          unstaged: true
        }
      ]
    };
  },
  async stageWorkspaceGit(request) {
    assert.equal(request.containerId, "container_1");
    assert.deepEqual(request.paths, ["README.md"]);

    return {
      exitCode: 0,
      stdout: "",
      stderr: ""
    };
  },
  async unstageWorkspaceGit(request) {
    assert.equal(request.containerId, "container_1");
    assert.deepEqual(request.paths, ["README.md"]);

    return {
      exitCode: 0,
      stdout: "",
      stderr: ""
    };
  },
  async commitWorkspaceGit(request) {
    assert.equal(request.containerId, "container_1");
    assert.equal(request.message, "initial");

    return {
      exitCode: 0,
      stdout: "[main abc123] initial\n",
      stderr: ""
    };
  },
  async pushWorkspaceGit(request) {
    assert.equal(request.containerId, "container_1");
    assert.equal(request.remote, "origin");
    assert.equal(request.branch, null);

    return {
      branch: "main",
      exitCode: 0,
      remote: "origin",
      stdout: "",
      stderr: ""
    };
  }
};

test("workspace git routes require authentication", async () => {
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
    url: "/workspaces/workspace_1/git/status"
  });

  assert.equal(response.statusCode, 401);

  const stage = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/git/stage",
    payload: {
      paths: ["README.md"]
    }
  });

  assert.equal(stage.statusCode, 401);

  await server.close();
});

test("workspace git write routes proxy stage, unstage, commit, and push", async () => {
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

  const stage = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/git/stage",
    headers,
    payload: {
      paths: ["README.md"]
    }
  });
  assert.equal(stage.statusCode, 200);
  assert.equal(stage.json().exitCode, 0);

  const unstage = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/git/unstage",
    headers,
    payload: {
      paths: ["README.md"]
    }
  });
  assert.equal(unstage.statusCode, 200);

  const commit = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/git/commit",
    headers,
    payload: {
      message: "initial"
    }
  });
  assert.equal(commit.statusCode, 200);
  assert.match(commit.json().stdout, /initial/);
  assert.deepEqual(
    memory.auditEvents.find((event) => event.action === "workspace.git_committed"),
    {
      userId: "user_1",
      workspaceId: "workspace_1",
      action: "workspace.git_committed",
      subjectType: "workspace_git",
      subjectId: "workspace_1",
      metadata: {
        messageLength: 7
      }
    }
  );
  assert.equal(JSON.stringify(memory.auditEvents).includes("initial"), false);

  const push = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/git/push",
    headers,
    payload: {}
  });
  assert.equal(push.statusCode, 200);
  assert.equal(push.json().branch, "main");

  await server.close();
});

test("workspace git push forwards the connected GitHub credential", async () => {
  const memory = createMemory();
  let gitAuthHeader: string | null | undefined;
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    providerStore: {
      async disconnect() {
        throw new Error("not used");
      },
      async getCredential(userId, provider) {
        assert.equal(userId, "user_1");
        assert.equal(provider, "GITHUB");
        return {
          encryptedBlob: encryptProviderCredential("test-token", config.authSecret),
          storageMode: "DB_ENCRYPTED"
        };
      },
      async listForUser() {
        return [];
      },
      async startConnect() {
        throw new Error("not used");
      },
      async updateStatus() {
        throw new Error("not used");
      }
    },
    runnerClient: {
      ...runnerClient,
      async pushWorkspaceGit(request) {
        gitAuthHeader = request.gitAuthHeader;
        return runnerClient.pushWorkspaceGit!(request);
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  const response = await server.inject({
    headers: { cookie: await authCookieFor("user_1") },
    method: "POST",
    payload: {},
    url: "/workspaces/workspace_1/git/push"
  });

  assert.equal(response.statusCode, 200);
  assert.equal(
    gitAuthHeader,
    `Authorization: Basic ${Buffer.from("x-access-token:test-token").toString("base64")}`
  );
  assert.equal(JSON.stringify(memory.auditEvents).includes("Basic"), false);

  await server.close();
});

test("workspace git write routes reject invalid input before runner calls", async () => {
  const memory = createMemory();
  let called = false;
  const server = await createApiServer({
    config,
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async stageWorkspaceGit() {
        called = true;
        return {
          exitCode: 0,
          stdout: "",
          stderr: ""
        };
      },
      async commitWorkspaceGit() {
        called = true;
        return {
          exitCode: 0,
          stdout: "",
          stderr: ""
        };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  const headers = {
    cookie: await authCookieFor("user_1")
  };

  const stage = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/git/stage",
    headers,
    payload: {
      paths: ["../secret"]
    }
  });
  assert.equal(stage.statusCode, 400);
  assert.equal(stage.json().error.code, "INVALID_GIT_INPUT");

  const commit = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_1/git/commit",
    headers,
    payload: {
      message: ""
    }
  });
  assert.equal(commit.statusCode, 400);
  assert.equal(commit.json().error.code, "INVALID_GIT_INPUT");
  assert.equal(called, false);

  await server.close();
});

test("workspace git write routes are scoped to workspace owner", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "POST",
    url: "/workspaces/workspace_2/git/stage",
    headers: {
      cookie: await authCookieFor("user_1")
    },
    payload: {
      paths: ["README.md"]
    }
  });

  assert.equal(response.statusCode, 404);

  await server.close();
});

test("workspace git routes are scoped to workspace owner", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_2/git/status",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 404);

  await server.close();
});

test("workspace git routes return status and selected diffs through the runner", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    config,
    runnerClient,
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  const headers = {
    cookie: await authCookieFor("user_1")
  };

  const status = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/git/status",
    headers
  });
  assert.equal(status.statusCode, 200);
  assert.equal(status.json().files[0].path, "README.md");
  assert.equal(status.json().files[0].unstaged, true);

  const diff = await server.inject({
    method: "GET",
    url: "/workspaces/workspace_1/git/diff?path=README.md",
    headers
  });
  assert.equal(diff.statusCode, 200);
  assert.equal(diff.json().path, "README.md");
  assert.match(diff.json().diff, /diff --git/);

  await server.close();
});

test("workspace git routes return typed runner errors", async () => {
  const memory = createMemory();
  const server = await createApiServer({
    config,
    runnerClient: {
      async getHealth() {
        throw new Error("not used");
      },
      async getWorkspaceGitDiff() {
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
    url: "/workspaces/workspace_1/git/diff?path=../secret",
    headers: {
      cookie: await authCookieFor("user_1")
    }
  });

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "INVALID_FILE_PATH");

  await server.close();
});
