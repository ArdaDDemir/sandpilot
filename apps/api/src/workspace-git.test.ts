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
import {
  openPullRequest,
  type OpenPullRequestInput
} from "./providers/github-pull-request.js";
import type { ProviderAccountRecord } from "./providers/types.js";
import type { RunnerClient } from "./runner/client.js";
import type { WorkspaceRecord, WorkspaceStore } from "./workspaces/types.js";

const unused = async (): Promise<never> => {
  throw new Error("not used");
};

const githubAccount: ProviderAccountRecord = {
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
      create: unused,
      async getCredential(userId, accountId) {
        assert.equal(userId, "user_1");
        assert.equal(accountId, githubAccount.id);
        return {
          encryptedBlob: encryptProviderCredential("test-token", config.authSecret),
          storageMode: "DB_ENCRYPTED"
        };
      },
      async listForUser() {
        return [githubAccount];
      },
      remove: unused,
      update: unused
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

const openPullRequestServer = async ({
  current = "feat/login",
  github = { name: "repo", owner: "example" } as { name: string; owner: string } | null,
  token = "test-token" as string | null
} = {}) => {
  const memory = createMemory();
  const opened: OpenPullRequestInput[] = [];
  const pushed: unknown[] = [];
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    async openPullRequest(input) {
      opened.push(input);
      return {
        existing: false,
        number: 7,
        ok: true,
        url: "https://github.com/example/repo/pull/7"
      };
    },
    providerStore: {
      create: unused,
      async getCredential() {
        return token
          ? {
              encryptedBlob: encryptProviderCredential(token, config.authSecret),
              storageMode: "DB_ENCRYPTED" as const
            }
          : null;
      },
      async listForUser() {
        return [githubAccount];
      },
      remove: unused,
      update: unused
    },
    runnerClient: {
      ...runnerClient,
      async getWorkspaceGitBranches() {
        return { branches: ["main", current], current, github };
      },
      async pushWorkspaceGit(request) {
        pushed.push({ ...request, gitAuthHeader: Boolean(request.gitAuthHeader) });
        return {
          branch: request.branch ?? "",
          exitCode: 0,
          remote: "origin",
          stderr: "",
          stdout: ""
        };
      },
      async switchWorkspaceGitBranch(request) {
        return { branch: request.branch, exitCode: 0, stderr: "", stdout: "" };
      }
    },
    userStore: memory.userStore,
    workspaceStore: memory.workspaceStore
  });
  const post = async (path: string, payload: object, userId = "user_1") =>
    server.inject({
      headers: { cookie: await authCookieFor(userId) },
      method: "POST",
      payload,
      url: `/workspaces/workspace_1/git/${path}`
    });

  return { memory, opened, post, pushed, server };
};

test("a pull request pushes the current branch and keeps the token in the API", async () => {
  const { memory, opened, post, pushed, server } = await openPullRequestServer();
  const response = await post("pull-request", {
    base: "main",
    body: "Details",
    draft: true,
    title: "Add login"
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    existing: false,
    number: 7,
    url: "https://github.com/example/repo/pull/7"
  });
  assert.deepEqual(pushed, [
    {
      branch: "feat/login",
      containerId: "container_1",
      gitAuthHeader: true,
      remote: "origin"
    }
  ]);
  assert.deepEqual(opened, [
    {
      base: "main",
      body: "Details",
      draft: true,
      head: "feat/login",
      repository: { name: "repo", owner: "example" },
      title: "Add login",
      token: "test-token"
    }
  ]);
  assert.equal(memory.auditEvents[0]?.action, "workspace.git_pull_request_opened");
  assert.equal(JSON.stringify(memory.auditEvents).includes("test-token"), false);

  await server.close();
});

test("a pull request is refused before anything is pushed", async () => {
  const input = { base: "main", title: "Add login" };

  for (const [options, payload, status, user] of [
    [{}, { ...input, title: " " }, 400],
    [{}, { ...input, base: "--all" }, 400],
    [{ current: "main" }, input, 400],
    [{ github: null }, input, 400],
    [{ token: null }, input, 409],
    [{}, input, 404, "user_2"]
  ] as const) {
    const { opened, post, pushed, server } = await openPullRequestServer(options);
    const response = await post("pull-request", payload, user);

    assert.equal(response.statusCode, status, response.body);
    assert.deepEqual([opened, pushed], [[], []]);
    await server.close();
  }
});

test("branches are created and switched with an audit event", async () => {
  const { memory, post, server } = await openPullRequestServer();

  assert.equal((await post("switch", { branch: "-x", create: true })).statusCode, 400);
  assert.equal((await post("switch", { branch: "feat/a", create: true })).statusCode, 200);
  assert.equal((await post("switch", { branch: "main" })).statusCode, 200);
  assert.equal((await post("switch", { branch: "main" }, "user_2")).statusCode, 404);
  assert.deepEqual(
    memory.auditEvents.map(({ action, metadata }) => [action, metadata]),
    [
      ["workspace.git_branch_created", { branch: "feat/a" }],
      ["workspace.git_branch_switched", { branch: "main" }]
    ]
  );

  await server.close();
});

test("GitHub answers are translated for the dashboard", async () => {
  const input: OpenPullRequestInput = {
    base: "main",
    body: "",
    draft: false,
    head: "feat/login",
    repository: { name: "repo", owner: "example" },
    title: "Add login",
    token: "test-token"
  };
  const pull = { html_url: "https://github.com/example/repo/pull/7", number: 7 };
  const answer = (...responses: Array<[number, unknown]>) => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      const [status, body] = responses[urls.length] ?? [500, {}];
      urls.push(url);
      return Response.json(body, { status });
    }) as unknown as typeof fetch;

    return { result: openPullRequest(input, fetchImpl), urls };
  };
  const created = answer([201, pull]);

  assert.deepEqual(await created.result, {
    existing: false,
    number: 7,
    ok: true,
    url: pull.html_url
  });
  assert.deepEqual(created.urls, ["https://api.github.com/repos/example/repo/pulls"]);

  const existing = answer([422, { message: "Validation Failed" }], [200, [pull]]);
  assert.deepEqual(await existing.result, {
    existing: true,
    number: 7,
    ok: true,
    url: pull.html_url
  });
  assert.equal(
    existing.urls[1],
    "https://api.github.com/repos/example/repo/pulls?head=example%3Afeat%2Flogin&state=open"
  );

  for (const [responses, message] of [
    [[[401, {}]], /Reconnect GitHub/],
    [[[403, {}]], /Pull requests: write/],
    [[[404, {}]], /example\/repo/],
    [[[422, { errors: [{ message: "No commits between main and feat/login" }] }], [200, []]], /No commits/],
    [[[422, { errors: [{ code: "invalid", field: "base" }] }], [200, []]], /base branch/],
    [[[201, { html_url: "javascript:alert(1)", number: 1 }]], /unexpected/],
    [[[503, null]], /HTTP 503/]
  ] as Array<[Array<[number, unknown]>, RegExp]>) {
    const result = await answer(...responses).result;
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.message, message);
  }

  const offline = await openPullRequest(input, async () => {
    throw new Error("test-token");
  });
  assert.deepEqual(offline, {
    message: "GitHub could not be reached from the API service.",
    ok: false
  });
});
