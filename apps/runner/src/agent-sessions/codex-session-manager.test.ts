import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CodexSessionManager,
  type CodexSessionProcess,
  type DockerCodexSessionClient,
  sanitizeCodexSessionOutput
} from "./codex-session-manager.js";

class FakeCodexProcess implements CodexSessionProcess {
  closed = false;
  input = "";

  close() {
    this.closed = true;
  }

  write(data: string) {
    this.input += data;
  }
}

test("codex session manager starts codex with mounted CODEX_HOME", async () => {
  const process = new FakeCodexProcess();
  const calls: unknown[] = [];
  const client: DockerCodexSessionClient = {
    async commandExists() {
      return true;
    },
    async hasCodexCredentialMount() {
      return true;
    },
    async openCodex(input) {
      calls.push(input);
      input.onData("Codex ready");
      return process;
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client });
  const started = await manager.start({
    agentSessionId: "session_1",
    containerId: "container_1",
    workspaceId: "workspace_1"
  });

  assert.equal("error" in started, false);

  if (!("error" in started)) {
    assert.equal(started.status, "RUNNING");
    assert.equal(started.processId, "session_1");
  }

  assert.equal(manager.has("session_1"), true);
  assert.deepEqual(
    (calls[0] as { command: string[]; codexHome: string }).command,
    ["codex"]
  );
  assert.equal(
    (calls[0] as { codexHome: string }).codexHome,
    "/home/agent/.sandpilot/codex"
  );
});

test("codex session manager allows one active session per workspace", async () => {
  const client: DockerCodexSessionClient = {
    async commandExists() {
      return true;
    },
    async hasCodexCredentialMount() {
      return true;
    },
    async openCodex() {
      return new FakeCodexProcess();
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client });
  await manager.start({
    agentSessionId: "session_1",
    containerId: "container_1",
    workspaceId: "workspace_1"
  });
  const second = await manager.start({
    agentSessionId: "session_2",
    containerId: "container_1",
    workspaceId: "workspace_1"
  });

  assert.deepEqual(second, {
    error: {
      code: "AGENT_SESSION_ALREADY_RUNNING",
      message: "A Codex session is already running for this workspace"
    }
  });
});

test("codex session manager reports missing Codex CLI", async () => {
  const client: DockerCodexSessionClient = {
    async commandExists() {
      return false;
    },
    async hasCodexCredentialMount() {
      return true;
    },
    async openCodex() {
      throw new Error("openCodex should not be called");
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client });

  assert.deepEqual(
    await manager.start({
      agentSessionId: "session_1",
      containerId: "container_1",
      workspaceId: "workspace_1"
    }),
    {
      error: {
        code: "CODEX_CLI_NOT_FOUND",
        message: "Codex CLI is not installed in the workspace container."
      }
    }
  );
});

test("codex session manager reports missing credential mount", async () => {
  const client: DockerCodexSessionClient = {
    async commandExists() {
      return true;
    },
    async hasCodexCredentialMount() {
      return false;
    },
    async openCodex() {
      throw new Error("openCodex should not be called");
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client });

  assert.deepEqual(
    await manager.start({
      agentSessionId: "session_1",
      containerId: "container_1",
      workspaceId: "workspace_1"
    }),
    {
      error: {
        code: "CODEX_CREDENTIAL_MOUNT_MISSING",
        message:
          "Codex credentials are not mounted in this workspace. Recreate the workspace after connecting Codex."
      }
    }
  );
});

test("codex session manager sanitizes token-shaped output", () => {
  assert.equal(
    sanitizeCodexSessionOutput('{"access_token":"secret","refresh_token":"secret"}'),
    "[redacted sensitive auth output]"
  );
  assert.equal(sanitizeCodexSessionOutput("Codex ready"), "Codex ready");
});
