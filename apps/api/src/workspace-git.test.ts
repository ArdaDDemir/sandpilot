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
import { listIssues, type ListIssuesInput } from "./providers/github-issues.js";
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
  const folders: unknown[] = [];
  const followed: unknown[] = [];
  const listed: ListIssuesInput[] = [];
  const opened: OpenPullRequestInput[] = [];
  const pushed: unknown[] = [];
  const server = await createApiServer({
    auditEventStore: memory.auditEventStore,
    config,
    async findPullRequest(input) {
      followed.push(input);
      return { message: "GitHub answered with HTTP 500.", ok: false };
    },
    async readJobLog(input) {
      followed.push(input);
      return { log: "Error: exit code 1", ok: true };
    },
    async listIssues(input) {
      listed.push(input);
      return input.query === "fail"
        ? { message: "GitHub answered with HTTP 500.", ok: false }
        : { issues: [], nextPage: 2, ok: true };
    },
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
      async commitWorkspaceGit(request) {
        folders.push(request);
        return { exitCode: 0, stderr: "", stdout: "" };
      },
      async getWorkspaceGitBranches(request) {
        folders.push(request);
        return { branches: ["main", current], current, github };
      },
      async getWorkspaceGitStatus(request) {
        folders.push(request);
        return { files: [] };
      },
      async listWorkspaceWorktrees(request) {
        folders.push(request);
        return { current: "main", worktrees: [{ branch: "fix/timer", name: "fix-timer" }] };
      },
      async removeWorkspaceWorktree(request) {
        folders.push(request);
        return request.force
          ? { status: "REMOVED" }
          : { error: { code: "WORKTREE_HAS_CHANGES", message: "There are changes." } };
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
  const request = async (method: "DELETE" | "GET", path: string, userId = "user_1") =>
    server.inject({
      headers: { cookie: await authCookieFor(userId) },
      method,
      url: `/workspaces/workspace_1/${path}`
    });

  return { folders, followed, listed, memory, opened, post, pushed, request, server };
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
      remote: "origin",
      worktree: null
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

test("Git runs in the folder of an agent when a request names one", async () => {
  const { folders, post, pushed, request, server } = await openPullRequestServer();

  assert.equal((await request("GET", "git/status?worktree=fix-timer")).statusCode, 200);
  assert.equal((await request("GET", "git/status?worktree=")).statusCode, 200);
  assert.equal(
    (await post("commit", { message: "Show minutes", worktree: "fix-timer" })).statusCode,
    200
  );
  assert.equal(
    (await post("pull-request", { base: "main", title: "Show minutes", worktree: "fix-timer" }))
      .statusCode,
    200
  );
  assert.deepEqual(folders, [
    { containerId: "container_1", worktree: "fix-timer" },
    { containerId: "container_1", worktree: null },
    { containerId: "container_1", message: "Show minutes", worktree: "fix-timer" },
    { containerId: "container_1", worktree: "fix-timer" }
  ]);
  assert.equal((pushed[0] as { worktree: unknown }).worktree, "fix-timer");

  for (const worktree of ["../etc", "a/b", "UPPER", "-x"]) {
    const query = new URLSearchParams({ worktree });
    assert.equal((await request("GET", `git/status?${query}`)).statusCode, 400);
    assert.equal((await post("commit", { message: "x", worktree })).statusCode, 400);
  }

  assert.equal((await post("commit", { message: "x", worktree: 5 })).statusCode, 400);
  assert.equal(folders.length, 4);

  await server.close();
});

test("folders of agents are listed, and removed with changes only by force", async () => {
  const { folders, memory, request, server } = await openPullRequestServer();

  assert.deepEqual((await request("GET", "git/worktrees")).json(), {
    current: "main",
    worktrees: [{ branch: "fix/timer", name: "fix-timer" }]
  });

  const refused = await request("DELETE", "git/worktrees/fix-timer");
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.json().error.code, "WORKTREE_HAS_CHANGES");
  assert.deepEqual(memory.auditEvents, []);

  const removed = await request("DELETE", "git/worktrees/fix-timer?force=true");
  assert.deepEqual(removed.json(), { status: "REMOVED" });
  assert.deepEqual(folders.slice(1), [
    { containerId: "container_1", force: false, worktree: "fix-timer" },
    { containerId: "container_1", force: true, worktree: "fix-timer" }
  ]);
  assert.deepEqual(
    memory.auditEvents.map(({ action, metadata }) => [action, metadata]),
    [["workspace.git_worktree_removed", { folder: "fix-timer" }]]
  );

  assert.equal((await request("DELETE", "git/worktrees/..%2Fsrc?force=true")).statusCode, 400);
  assert.equal((await request("DELETE", "git/worktrees/fix-timer", "user_2")).statusCode, 404);
  assert.equal((await request("GET", "git/worktrees", "user_2")).statusCode, 404);
  assert.equal(folders.length, 3);

  await server.close();
});

test("issues come from the repository of the workspace, also without a GitHub account", async () => {
  for (const token of ["test-token", null]) {
    const { listed, request, server } = await openPullRequestServer({ token });
    const response = await request("GET", "github/issues?query=%20timer%20&page=3");

    assert.deepEqual(response.json(), {
      issues: [],
      nextPage: 2,
      repository: { name: "repo", owner: "example" }
    });
    assert.deepEqual(listed, [
      { page: 3, query: "timer", repository: { name: "repo", owner: "example" }, token }
    ]);

    const failed = await request("GET", "github/issues?query=fail");
    assert.equal(failed.statusCode, 502);
    assert.equal(failed.json().error, "GitHub answered with HTTP 500.");

    for (const query of ["page=0", "page=x", "page=101", `query=${"x".repeat(151)}`]) {
      assert.equal((await request("GET", `github/issues?${query}`)).statusCode, 400);
    }

    assert.equal((await request("GET", "github/issues", "user_2")).statusCode, 404);
    assert.equal(listed.length, 2);
    await server.close();
  }

  const { listed, request, server } = await openPullRequestServer({ github: null });
  assert.equal((await request("GET", "github/issues")).statusCode, 400);
  assert.equal(listed.length, 0);
  await server.close();
});

test("the pull request and logs are read for the branch of the folder", async () => {
  const { followed, folders, request, server } = await openPullRequestServer();
  const repository = { name: "repo", owner: "example" };
  const failed = await request("GET", "github/pull-request?worktree=fix-timer");

  assert.equal(failed.statusCode, 502);
  assert.equal(failed.json().error, "GitHub answered with HTTP 500.");
  assert.deepEqual(folders, [{ containerId: "container_1", worktree: "fix-timer" }]);

  const log = await request("GET", "github/jobs/77/log");
  assert.deepEqual(log.json(), { log: "Error: exit code 1" });
  assert.deepEqual(followed, [
    { branch: "feat/login", repository, token: "test-token" },
    { jobId: 77, repository, token: "test-token" }
  ]);

  assert.equal((await request("GET", "github/jobs/x/log")).statusCode, 400);
  assert.equal((await request("GET", "github/pull-request", "user_2")).statusCode, 404);
  assert.equal((await request("GET", "github/jobs/77/log", "user_2")).statusCode, 404);
  assert.equal(followed.length, 2);
  await server.close();
});

test("without a GitHub account there is no pull request to follow", async () => {
  const { followed, request, server } = await openPullRequestServer({ token: null });

  assert.deepEqual((await request("GET", "github/pull-request")).json(), { pullRequest: null });
  assert.equal((await request("GET", "github/jobs/77/log")).statusCode, 409);
  assert.equal(followed.length, 0);
  await server.close();

  const elsewhere = await openPullRequestServer({ github: null });
  assert.deepEqual((await elsewhere.request("GET", "github/pull-request")).json(), {
    pullRequest: null
  });
  assert.equal((await elsewhere.request("GET", "github/jobs/77/log")).statusCode, 400);
  await elsewhere.server.close();
});

const issue = (number: number, changes: object = {}) => ({
  author_association: "NONE",
  body: "The list shows seconds.\r\nIt should show minutes.",
  comments: 2,
  html_url: `https://github.com/Example/repo/issues/${number}`,
  labels: [{ name: "bug" }, { name: null }],
  number,
  title: "Show minutes",
  updated_at: "2026-12-01T10:00:00Z",
  user: { login: "sample-user" },
  ...changes
});

/** Answers the requests to GitHub in order, and keeps what was asked. */
const gitHubWith = (...responses: Array<[body: unknown, init?: ResponseInit]>) => {
  const requests: Array<{ authorization: string | null; url: string }> = [];
  const fetchImpl = (async (url: string, { headers }: RequestInit) => {
    const [body, init] = responses[requests.length] ?? [{}, { status: 500 }];
    requests.push({ authorization: new Headers(headers).get("authorization"), url });
    return Response.json(body, init);
  }) as unknown as typeof fetch;
  const list = (input: Partial<ListIssuesInput> = {}) =>
    listIssues(
      {
        page: 1,
        query: "",
        repository: { name: "repo", owner: "example" },
        token: "test-token",
        ...input
      },
      fetchImpl
    );

  return { list, requests };
};

test("open issues are listed without pull requests", async () => {
  const next = { headers: { link: '<https://api.github.com/x?page=3>; rel="next"' } };
  const { list, requests } = gitHubWith(
    [[issue(1, { pull_request: {} })], next],
    [
      [
        issue(2),
        issue(3, { author_association: "MEMBER", body: null, labels: ["docs"], user: null }),
        issue(4, { body: "x".repeat(20_000) }),
        issue(5, { html_url: "https://example.com/Example/repo/issues/5" }),
        null
      ],
      next
    ]
  );
  const result = await list();

  assert.ok(result.ok);
  // The first page had only a pull request, so the second one was fetched as well.
  assert.deepEqual(requests, [
    {
      authorization: "Bearer test-token",
      url: "https://api.github.com/repos/example/repo/issues?page=1&per_page=30&sort=updated&state=open"
    },
    {
      authorization: "Bearer test-token",
      url: "https://api.github.com/repos/example/repo/issues?page=2&per_page=30&sort=updated&state=open"
    }
  ]);
  assert.equal(result.nextPage, 3);
  assert.deepEqual(result.issues.slice(0, 2), [
    {
      author: "sample-user",
      authorIsTrusted: false,
      body: "The list shows seconds.\nIt should show minutes.",
      comments: 2,
      labels: ["bug"],
      number: 2,
      title: "Show minutes",
      updatedAt: "2026-12-01T10:00:00Z",
      url: "https://github.com/Example/repo/issues/2"
    },
    {
      author: null,
      authorIsTrusted: true,
      body: "",
      comments: 2,
      labels: ["docs"],
      number: 3,
      title: "Show minutes",
      updatedAt: "2026-12-01T10:00:00Z",
      url: "https://github.com/Example/repo/issues/3"
    }
  ]);
  assert.equal(result.issues.length, 3);
  assert.match(result.issues[2]?.body ?? "", /^x{15000}\n\n\(The rest of the issue was left out\.\)$/);
});

test("issues are found by words and by number", async () => {
  const search = gitHubWith([{ items: [issue(2)], total_count: 1 }]);
  const found = await search.list({ page: 2, query: "label:bug timer", token: null });

  assert.ok(found.ok);
  assert.deepEqual([found.issues.length, found.nextPage], [1, null]);
  assert.equal(search.requests[0]?.authorization, null);
  assert.equal(
    new URL(search.requests[0]?.url ?? "").searchParams.get("q"),
    "label:bug timer repo:example/repo is:issue is:open"
  );

  const byNumber = gitHubWith([issue(12)], [{}, { status: 404 }], [issue(14, { pull_request: {} })]);
  const results = [];

  for (const query of ["#12", "13", "14"]) {
    const result = await byNumber.list({ query });
    results.push(result.ok && result.issues.map(({ number }) => number));
  }

  assert.deepEqual(results, [[12], [], []]);
  assert.equal(byNumber.requests[0]?.url, "https://api.github.com/repos/example/repo/issues/12");
});

test("problems with issues are explained", async () => {
  const limited = { headers: { "x-ratelimit-remaining": "0" }, status: 403 };

  for (const [init, input, message] of [
    [{ status: 401 }, {}, /Reconnect GitHub under Accounts/],
    [{ status: 403 }, {}, /"Issues: read" access to example\/repo/],
    [{ status: 404 }, {}, /"Issues: read" access/],
    [{ status: 404 }, { token: null }, /Connect GitHub under Accounts to read a private/],
    [{ status: 422 }, { query: "x", token: null }, /Connect GitHub under Accounts to read/],
    [{ status: 422 }, { query: "is:" }, /does not understand this search: is:/],
    [{ status: 410 }, {}, /turned off in example\/repo/],
    [limited, {}, /Try again in a few minutes/],
    [limited, { token: null }, /few requests without an account/],
    [{ status: 503 }, {}, /HTTP 503/]
  ] as Array<[ResponseInit, Partial<ListIssuesInput>, RegExp]>) {
    const result = await gitHubWith([{}, init]).list(input);
    assert.match(result.ok ? "" : result.message, message);
  }

  const offline = await listIssues(
    { page: 1, query: "", repository: { name: "repo", owner: "example" }, token: "test-token" },
    async () => {
      throw new Error("test-token");
    }
  );
  assert.deepEqual(offline, {
    message: "GitHub could not be reached from the API service.",
    ok: false
  });
});
