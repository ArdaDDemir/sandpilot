import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { createRunnerServer } from "./server.js";
import {
  CodexAuthManager,
  sanitizeCodexAuthLine
} from "./provider-auth/codex-auth-manager.js";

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
  const server = await createRunnerServer();

  const response = await server.inject({
    method: "GET",
    url: "/health"
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    status: "ok",
    service: "runner"
  });

  await server.close();
});

test("runner exposes typed codex auth and workspace RPC stubs", async () => {
  const children: FakeChildProcess[] = [];
  const codexAuthManager = new CodexAuthManager({
    secretsRoot: "C:/sandpilot-test-secrets",
    spawnProcess() {
      const child = new FakeChildProcess();
      children.push(child);
      return child;
    }
  });
  const server = await createRunnerServer({
    codexAuthManager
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
  assert.equal(codexStart.json().status, "PENDING");
  assert.equal(codexStart.json().message, "Codex auth started");

  const codexStatus = await server.inject({
    method: "POST",
    url: "/rpc/codex/auth/status",
    payload: {
      providerAccountId: "provider_1",
      userId: "user_1"
    }
  });
  assert.equal(codexStatus.statusCode, 200);
  assert.equal(codexStatus.json().status, "PENDING");

  const workspace = await server.inject({
    method: "POST",
    url: "/rpc/workspaces/create",
    payload: {
      userId: "user_1",
      workspaceId: "workspace_1"
    }
  });
  assert.equal(workspace.statusCode, 200);
  assert.equal(workspace.json().status, "STUBBED");
  assert.equal(workspace.json().workspaceId, "workspace_1");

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

  await server.close();
  children[0]?.kill();
});

test("codex auth manager sanitizes sensitive output", () => {
  assert.equal(
    sanitizeCodexAuthLine('{"access_token":"secret","refresh_token":"secret"}'),
    "[redacted sensitive auth output]"
  );
  assert.equal(
    sanitizeCodexAuthLine("Open https://auth.openai.com/device and enter ABCD-EFGH"),
    "Open https://auth.openai.com/device and enter ABCD-EFGH"
  );
});

test("codex auth manager uses a user-specific CODEX_HOME and allows one active job", async () => {
  const children: FakeChildProcess[] = [];
  const spawned: Array<{
    command: string;
    args: string[];
    env: NodeJS.ProcessEnv;
  }> = [];
  const manager = new CodexAuthManager({
    secretsRoot: "C:/sandpilot-test-secrets",
    spawnProcess(command, args, options) {
      const child = new FakeChildProcess();
      children.push(child);
      spawned.push({
        command,
        args,
        env: options.env ?? {}
      });
      return child;
    }
  });

  const first = await manager.start({
    providerAccountId: "provider_1",
    userId: "user_1"
  });
  const second = await manager.start({
    providerAccountId: "provider_1",
    userId: "user_1"
  });

  assert.equal(first.status, "PENDING");
  assert.equal(second.status, "PENDING");
  assert.equal(second.message, "Codex auth is already running");
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0]?.command, "codex");
  assert.deepEqual(spawned[0]?.args, ["login", "--device-auth"]);
  assert.match(spawned[0]?.env.CODEX_HOME ?? "", /users[\\/]+user_1[\\/]+codex$/);

  children[0]?.kill();
});
