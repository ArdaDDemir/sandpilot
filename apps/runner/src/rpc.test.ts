import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { access, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentSessionManager } from "./agent-sessions/agent-session-manager.js";
import { createRunnerServer } from "./server.js";
import {
  CodexAuthManager,
  sanitizeCodexAuthLine
} from "./provider-auth/codex-auth-manager.js";
import { createSecretPathResolver } from "./secrets/secret-paths.js";

class FakeChildProcess extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  killed = false;

  kill() {
    this.killed = true;
    this.emit("exit", null, "SIGTERM");
    return true;
  }
}

test("runner exposes health", async () => {
  const server = await createRunnerServer({
    codexCliAvailable: async () => true,
    runnerVersion: "test-version",
    secretsRoot: "C:/sandpilot-test-secrets"
  });

  const response = await server.inject({
    method: "GET",
    url: "/health"
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    codexCli: {
      available: true
    },
    secretsDir: path.resolve("C:/sandpilot-test-secrets"),
    status: "ok",
    service: "runner",
    version: "test-version"
  });

  await server.close();
});

test("runner health treats Codex availability probe errors as unavailable", async () => {
  const server = await createRunnerServer({
    codexCliAvailable: async () => {
      throw new Error("spawn EPERM");
    },
    runnerVersion: "test-version",
    secretsRoot: "C:/sandpilot-test-secrets"
  });

  const response = await server.inject({
    method: "GET",
    url: "/health"
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().codexCli.available, false);

  await server.close();
});

test("runner RPC requires the shared token while health stays open", async () => {
  const server = await createRunnerServer({
    authToken: "runner-token",
    codexCliAvailable: async () => true,
    diagnosticsService: {
      async getDiagnostics() {
        return { checkedAt: new Date(0).toISOString(), checks: [], service: "runner" };
      }
    }
  });
  const status = async (url: string, authorization?: string) =>
    (
      await server.inject({
        headers: authorization ? { authorization } : {},
        url
      })
    ).statusCode;

  assert.equal(await status("/health"), 200);
  assert.equal(await status("/rpc/diagnostics"), 401);
  assert.equal(await status("/rpc/diagnostics", "Bearer wrong"), 401);
  assert.equal(await status("/rpc/diagnostics", "Bearer runner-token"), 200);
  assert.equal(await status("/rpc/workspaces/terminal?containerId=x"), 401);

  await server.close();
});

test("runner exposes diagnostics", async () => {
  const server = await createRunnerServer({
    diagnosticsService: {
      async getDiagnostics() {
        return {
          checkedAt: "2026-05-02T00:00:00.000Z",
          checks: [
            {
              id: "docker",
              label: "Docker daemon",
              message: "Docker daemon is reachable.",
              status: "OK"
            }
          ],
          service: "runner"
        };
      }
    }
  });

  const response = await server.inject({
    method: "GET",
    url: "/rpc/diagnostics"
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    checkedAt: "2026-05-02T00:00:00.000Z",
    checks: [
      {
        id: "docker",
        label: "Docker daemon",
        message: "Docker daemon is reachable.",
        status: "OK"
      }
    ],
    service: "runner"
  });

  await server.close();
});

test("runner exposes typed codex auth and workspace RPC stubs", async () => {
  const secretsRoot = await makeTempSecretsRoot();
  const server = await createRunnerServer({
    codexCliAvailable: async () => false,
    secretsRoot,
    workspaceLifecycleService: {
      async createWorkspaceContainer(workspaceId) {
        return {
          containerId: "container_1",
          defaultBranch: null,
          status: "RUNNING",
          volumeName: `sandpilot_vol_${workspaceId}`,
          workspaceId
        };
      },
      async deleteWorkspace() {
        return {
          containerRemoved: true,
          volumeRemoved: true
        };
      },
      async inspectWorkspaceContainer(containerId) {
        return {
          containerId,
          status: "RUNNING"
        };
      },
      async startWorkspaceContainer() {
        return {
          status: "RUNNING"
        };
      },
      async stopWorkspaceContainer() {
        return {
          status: "STOPPED"
        };
      }
    },
    workspaceExecService: {
      async execCommand(containerId, argv) {
        return {
          exitCode: 0,
          stderr: "",
          stdout: `ran ${argv.join(" ")} in ${containerId}`
        };
      }
    }
  });

  const codexStart = await server.inject({
    method: "POST",
    url: "/rpc/codex/auth/start",
    payload: {
      providerAccountId: "provider_1",
      userId: "user_1"
    }
  });
  assert.equal(codexStart.statusCode, 200);
  assert.deepEqual(codexStart.json(), {
    error: {
      code: "CODEX_CLI_NOT_FOUND",
      message: "Codex CLI is not installed or not available to the runner."
    }
  });

  const codexStatus = await server.inject({
    method: "POST",
    url: "/rpc/codex/auth/status",
    payload: {
      providerAccountId: "provider_1",
      userId: "user_1"
    }
  });
  assert.equal(codexStatus.statusCode, 200);
  assert.equal(codexStatus.json().status, "NOT_STARTED");

  const agentSessionStatus = await server.inject({
    method: "POST",
    url: "/rpc/agent-sessions/status",
    payload: {
      agentSessionId: "session_1"
    }
  });
  assert.equal(agentSessionStatus.statusCode, 200);
  assert.deepEqual(agentSessionStatus.json(), {
    status: "STOPPED"
  });

  const workspace = await server.inject({
    method: "POST",
    url: "/rpc/workspaces/create",
    payload: {
      userId: "user_1",
      workspaceId: "workspace_1"
    }
  });
  assert.equal(workspace.statusCode, 200);
  assert.equal(workspace.json().status, "RUNNING");
  assert.equal(workspace.json().workspaceId, "workspace_1");
  assert.equal(workspace.json().containerId, "container_1");

  const start = await server.inject({
    method: "POST",
    url: "/rpc/workspaces/start",
    payload: {
      containerId: "container_1"
    }
  });
  assert.equal(start.statusCode, 200);
  assert.equal(start.json().status, "RUNNING");

  const stop = await server.inject({
    method: "POST",
    url: "/rpc/workspaces/stop",
    payload: {
      containerId: "container_1"
    }
  });
  assert.equal(stop.statusCode, 200);
  assert.equal(stop.json().status, "STOPPED");

  const inspect = await server.inject({
    method: "POST",
    url: "/rpc/workspaces/inspect",
    payload: {
      containerId: "container_1"
    }
  });
  assert.equal(inspect.statusCode, 200);
  assert.equal(inspect.json().status, "RUNNING");

  const deleted = await server.inject({
    method: "POST",
    url: "/rpc/workspaces/delete",
    payload: {
      removeVolume: true,
      volumeName: "sandpilot_vol_workspace_1",
      workspaceId: "workspace_1"
    }
  });
  assert.equal(deleted.statusCode, 200);
  assert.deepEqual(deleted.json(), {
    containerRemoved: true,
    volumeRemoved: true
  });

  const terminal = await server.inject({
    method: "POST",
    url: "/rpc/workspaces/start-terminal",
    payload: {
      workspaceId: "workspace_1"
    }
  });
  assert.equal(terminal.statusCode, 200);
  assert.equal(terminal.json().status, "STUBBED");
  assert.equal(terminal.json().terminalId, "stub-terminal");

  const exec = await server.inject({
    method: "POST",
    url: "/rpc/workspaces/exec",
    payload: {
      argv: ["whoami"],
      containerId: "container_1"
    }
  });
  assert.equal(exec.statusCode, 200);
  assert.deepEqual(exec.json(), {
    exitCode: 0,
    stderr: "",
    stdout: "ran whoami in container_1"
  });

  await server.close();
});

test("runner closes when its agents have ended", async () => {
  const agentSessionManager = new AgentSessionManager({
    dockerClient: {
      commandExists: async () => true,
      isContainerRunning: async () => true,
      openAgent: async () => ({
        close: () => new Promise((resolve) => setTimeout(resolve, 50)).then(() => void (ended += 1)),
        resize() {},
        write() {}
      })
    }
  });
  const server = await createRunnerServer({ agentSessionManager });
  let ended = 0;

  for (const worktree of ["fix-a", "fix-b"]) {
    await agentSessionManager.start({
      agentSessionId: worktree,
      containerId: "container_1",
      credential: null,
      provider: "CLAUDE",
      providerSessionId: "conversation_1",
      workspaceId: "workspace_1",
      worktree
    });
  }

  await server.close();
  assert.equal(ended, 2);
});

test("runner keeps the folder of a working agent, and reaches the agent", async () => {
  const removed: unknown[] = [];
  const unused = async (): Promise<never> => {
    throw new Error("not used");
  };
  const agentSessionManager = new AgentSessionManager({
    dockerClient: {
      commandExists: async () => true,
      isContainerRunning: async () => true,
      async openAgent({ onData }) {
        // It shows what is typed until Enter.
        const show = (text: string) =>
          void onData(`\u001b[?2004h\u001b[2J\u001b[H${"─".repeat(20)}\r\n❯ ${text}`);
        show("");

        return { close() {}, resize() {}, write: (data) => show(data === "\r" ? "" : data) };
      }
    },
    readChat: async ({ conversation, cursor }) => ({
      cursor: `${conversation}:1`,
      entries: [],
      reset: cursor === null,
      truncated: false
    })
  });
  const server = await createRunnerServer({
    agentSessionManager,
    codexCliAvailable: async () => false,
    workspaceGitService: {
      addWorktree: unused,
      branches: unused,
      commit: unused,
      diff: unused,
      push: unused,
      async removeWorktree(request) {
        removed.push(request);
        return { status: "REMOVED" };
      },
      stage: unused,
      status: unused,
      switchBranch: unused,
      unstage: unused,
      worktrees: async () => ({ current: "main", worktrees: [] })
    }
  });
  const call = async (route: string, payload: Record<string, unknown>) =>
    (await server.inject({ method: "POST", payload, url: `/rpc/${route}` })).json();
  const folder = { containerId: "container_1", worktree: "fix-a" };

  await call("agent-sessions/start", {
    ...folder,
    agentSessionId: "session_1",
    credential: null,
    provider: "CLAUDE",
    providerSessionId: "conversation_1",
    workspaceId: "workspace_1"
  });
  assert.deepEqual(await call("agent-sessions/activities", { workspaceId: "workspace_1" }), {
    activities: { session_1: "WORKING" }
  });
  assert.deepEqual(
    await call("agent-sessions/chat", {
      agentSessionId: "session_1",
      containerId: "container_1",
      provider: "CLAUDE",
      providerSessionId: "conversation_1"
    }),
    {
      activity: "WORKING",
      cursor: "conversation_1:1",
      entries: [],
      question: null,
      reset: true,
      truncated: false
    }
  );
  assert.deepEqual(
    await call("agent-sessions/prompt", { agentSessionId: "session_1", prompt: "Hi" }),
    { status: "SENT" }
  );
  assert.equal(
    (await call("agent-sessions/answer", { agentSessionId: "session_1", option: 0, questionId: "x" }))
      .error.code,
    "AGENT_QUESTION_CHANGED"
  );

  assert.equal(
    (await call("workspaces/git/worktrees/remove", { ...folder, force: true })).error.code,
    "AGENT_SESSION_ALREADY_RUNNING"
  );
  assert.deepEqual(removed, []);
  await call("agent-sessions/stop", { agentSessionId: "session_1" });
  assert.deepEqual(await call("workspaces/git/worktrees/remove", folder), { status: "REMOVED" });
  assert.deepEqual(removed, [{ ...folder, force: false }]);
  assert.deepEqual(await call("workspaces/git/worktrees", folder), {
    current: "main",
    worktrees: []
  });

  await server.close();
});

test("codex auth manager allows one active job per user", async () => {
  const children: FakeChildProcess[] = [];
  const localCodexHome = await mkdtemp(path.join(os.tmpdir(), "sandpilot-empty-codex-"));
  const manager = new CodexAuthManager({
    codexCliAvailable: async () => true,
    localCodexHome,
    secretsRoot: "C:/sandpilot-test-secrets",
    spawnProcess() {
      const child = new FakeChildProcess();
      children.push(child);
      return child;
    }
  });

  const first = await manager.start({
    accountId: null,
    importLocal: true,
    userId: "user_1"
  });
  const second = await manager.start({
    accountId: null,
    importLocal: true,
    userId: "user_1"
  });

  assert.equal("error" in first, false);
  assert.equal("error" in second, false);
  assert.equal(children.length, 1);

  if (!("error" in second)) {
    assert.equal(second.status, "PENDING");
    assert.equal(second.message, "Codex auth is already running");
  }

  children[0]?.kill();
});

test("sign-ins that start together do not disturb each other", async () => {
  const children: FakeChildProcess[] = [];
  const secretsRoot = await makeTempSecretsRoot();
  const manager = new CodexAuthManager({
    codexCliAvailable: async () => true,
    localCodexHome: await mkdtemp(path.join(os.tmpdir(), "sandpilot-empty-codex-")),
    secretsRoot,
    spawnProcess() {
      const child = new FakeChildProcess();
      children.push(child);
      return child;
    }
  });
  const login = { accountId: "account_1", userId: "user_1" };
  const start = () => manager.start({ ...login, importLocal: false });

  const both = await Promise.all([start(), start()]);
  assert.deepEqual(
    both.map((response) => ("error" in response ? "ERROR" : response.status)),
    ["PENDING", "PENDING"]
  );
  assert.equal(children.length, 1);

  // The process of an earlier sign-in can end after the next one has started.
  children[0]?.emit("error", new Error("failed"));
  await start();
  assert.equal(children.length, 2);
  children[0]?.emit("exit", 1, null);
  assert.equal((await manager.status(login)).status, "PENDING");
  await manager.disconnect(login);

  // Nothing may start for an account that was removed in the meantime.
  const starting = start();
  await manager.disconnect(login);
  assert.equal("error" in (await starting), true);
  assert.equal(children.length, 2);
  assert.equal((await manager.status(login)).status, "NOT_STARTED");
});

test("codex auth manager spawns the resolved Codex command", async () => {
  const child = new FakeChildProcess();
  const localCodexHome = await mkdtemp(path.join(os.tmpdir(), "sandpilot-empty-codex-"));
  let spawned:
    | {
        args: string[];
        command: string;
        shell?: boolean;
      }
    | null = null;
  const manager = new CodexAuthManager({
    codexCliAvailable: async () => true,
    localCodexHome,
    resolveCodexCommand: async () => ({
      argsPrefix: [],
      command: "codex.cmd",
      shell: true
    }),
    secretsRoot: "C:/sandpilot-test-secrets",
    spawnProcess(command, args, options) {
      spawned = {
        args,
        command,
        shell: options.shell
      };
      return child;
    }
  });

  await manager.start({
    accountId: null,
    importLocal: true,
    userId: "user_1"
  });

  assert.deepEqual(spawned, {
    args: ["login", "--device-auth"],
    command: "codex.cmd",
    shell: true
  });
  child.kill();
});

test("codex auth manager imports an existing local Codex login before device auth", async () => {
  const localCodexHome = await mkdtemp(path.join(os.tmpdir(), "sandpilot-local-codex-"));
  const secretsRoot = await makeTempSecretsRoot();
  await writeFile(path.join(localCodexHome, "auth.json"), "{}");
  let spawned = false;
  const manager = new CodexAuthManager({
    codexCliAvailable: async () => true,
    localCodexHome,
    secretsRoot,
    spawnProcess() {
      spawned = true;
      return new FakeChildProcess();
    }
  });

  const response = await manager.start({
    accountId: null,
    importLocal: true,
    userId: "user_1"
  });

  assert.deepEqual(response, {
    status: "CONNECTED",
    message: "Imported existing local Codex login"
  });
  assert.equal(spawned, false);

  // A second account must not become a copy of the first one.
  const second = await manager.start({
    accountId: "account_2",
    importLocal: false,
    userId: "user_1"
  });
  assert.equal("error" in second ? null : second.status, "PENDING");
  assert.equal(spawned, true);
  assert.equal((await manager.status({ accountId: null, userId: "user_1" })).status, "CONNECTED");
  await manager.disconnect({ accountId: "account_2", userId: "user_1" });
  assert.equal((await manager.status({ accountId: null, userId: "user_1" })).status, "CONNECTED");
});

test("codex auth manager sanitizes sensitive output", () => {
  assert.equal(
    sanitizeCodexAuthLine('{"access_token":"secret","refresh_token":"secret"}'),
    "[redacted sensitive auth output]"
  );
  assert.equal(
    sanitizeCodexAuthLine(`${String.fromCharCode(27)}]10;?${String.fromCharCode(27)}\\`),
    ""
  );
  assert.equal(
    sanitizeCodexAuthLine("Open https://auth.openai.com/device and enter ABCD-EFGH"),
    "Open https://auth.openai.com/device and enter ABCD-EFGH"
  );
});

test("disconnect removes only the directory of that account", async () => {
  const secretsRoot = await makeTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  const firstUserDir = resolver.providerDir("user_1", "codex");
  const secondUserDir = resolver.providerDir("user_2", "codex");
  const otherAccountDir = resolver.codexDir("user_1", "account_2");
  await mkdir(firstUserDir, { recursive: true });
  await mkdir(otherAccountDir, { recursive: true });
  await mkdir(secondUserDir, { recursive: true });
  await writeFile(path.join(firstUserDir, "auth.json"), "{}");
  await writeFile(path.join(secondUserDir, "auth.json"), "{}");

  const manager = new CodexAuthManager({
    codexCliAvailable: async () => true,
    secretsRoot,
    spawnProcess() {
      return new FakeChildProcess();
    }
  });

  await manager.disconnect({ accountId: null, userId: "user_1" });

  await assert.rejects(access(firstUserDir));
  await assert.doesNotReject(access(secondUserDir));
  await assert.doesNotReject(access(otherAccountDir));
});

test("secret path resolver prevents userId path traversal", async () => {
  const secretsRoot = await makeTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  const maliciousDir = resolver.providerDir("../../outside", "codex");
  const relative = path.relative(secretsRoot, maliciousDir);

  assert.equal(path.isAbsolute(relative), false);
  assert.equal(relative.startsWith(".."), false);
  assert.doesNotMatch(relative, /\.\./);
  assert.match(relative, /^users/);
});

const makeTempSecretsRoot = async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sandpilot-secrets-"));
  return path.resolve(root);
};
