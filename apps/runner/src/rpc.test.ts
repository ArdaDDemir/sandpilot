import assert from "node:assert/strict";
import { test } from "node:test";
import { createRunnerServer } from "./server.js";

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
  const server = await createRunnerServer();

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
  assert.equal(codexStart.json().message, "Codex auth start is not implemented yet");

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
});
