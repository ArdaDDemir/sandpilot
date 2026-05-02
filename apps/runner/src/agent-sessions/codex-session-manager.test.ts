import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  CodexSessionManager,
  type CodexSessionProcess,
  type DockerCodexSessionClient,
  sanitizeCodexSessionOutput
} from "./codex-session-manager.js";
import { createSecretPathResolver } from "../secrets/secret-paths.js";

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
    async getCodexCredentialMount() {
      return {
        readOnly: true,
        source: resolver.providerDir("user_1", "codex")
      };
    },
    async isContainerRunning() {
      return true;
    },
    async openCodex(input) {
      calls.push(input);
      input.onData("Codex ready");
      return process;
    }
  };
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  await mkdir(resolver.providerDir("user_1", "codex"), { recursive: true });
  await writeFile(path.join(resolver.providerDir("user_1", "codex"), "auth.json"), "{}");
  const manager = new CodexSessionManager({
    dockerClient: client,
    secretsRoot
  });
  const started = await manager.start({
    agentSessionId: "session_1",
    containerId: "container_1",
    userId: "user_1",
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
    "/home/agent/.codex"
  );

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex session manager allows one active session per workspace", async () => {
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  await mkdir(resolver.providerDir("user_1", "codex"), { recursive: true });
  await writeFile(path.join(resolver.providerDir("user_1", "codex"), "auth.json"), "{}");
  const client: DockerCodexSessionClient = {
    async commandExists() {
      return true;
    },
    async getCodexCredentialMount() {
      return {
        readOnly: true,
        source: resolver.providerDir("user_1", "codex")
      };
    },
    async isContainerRunning() {
      return true;
    },
    async openCodex() {
      return new FakeCodexProcess();
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client, secretsRoot });
  await manager.start({
    agentSessionId: "session_1",
    containerId: "container_1",
    userId: "user_1",
    workspaceId: "workspace_1"
  });
  const second = await manager.start({
    agentSessionId: "session_2",
    containerId: "container_1",
    userId: "user_1",
    workspaceId: "workspace_1"
  });

  assert.deepEqual(second, {
    error: {
      code: "AGENT_SESSION_ALREADY_RUNNING",
      message: "A Codex session is already running for this workspace"
    }
  });

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex session manager reports missing Codex CLI", async () => {
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  await mkdir(resolver.providerDir("user_1", "codex"), { recursive: true });
  await writeFile(path.join(resolver.providerDir("user_1", "codex"), "auth.json"), "{}");
  const client: DockerCodexSessionClient = {
    async commandExists() {
      return false;
    },
    async getCodexCredentialMount() {
      return {
        readOnly: true,
        source: resolver.providerDir("user_1", "codex")
      };
    },
    async isContainerRunning() {
      return true;
    },
    async openCodex() {
      throw new Error("openCodex should not be called");
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client, secretsRoot });

  assert.deepEqual(
    await manager.start({
      agentSessionId: "session_1",
      containerId: "container_1",
      userId: "user_1",
      workspaceId: "workspace_1"
    }),
    {
      error: {
        code: "CODEX_CLI_NOT_FOUND",
        message: "Codex CLI is not installed in the workspace container."
      }
    }
  );

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex session manager reports missing credential mount", async () => {
  const client: DockerCodexSessionClient = {
    async commandExists() {
      return true;
    },
    async getCodexCredentialMount() {
      return null;
    },
    async isContainerRunning() {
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
      userId: "user_1",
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

test("codex session manager reports stopped workspace containers", async () => {
  const client: DockerCodexSessionClient = {
    async commandExists() {
      throw new Error("commandExists should not be called");
    },
    async getCodexCredentialMount() {
      throw new Error("getCodexCredentialMount should not be called");
    },
    async isContainerRunning() {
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
      userId: "user_1",
      workspaceId: "workspace_1"
    }),
    {
      error: {
        code: "WORKSPACE_NOT_RUNNING",
        message: "Workspace container is not running."
      }
    }
  );
});

test("codex session manager rejects mounts from another user's secret directory", async () => {
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  await mkdir(resolver.providerDir("user_1", "codex"), { recursive: true });
  await writeFile(path.join(resolver.providerDir("user_1", "codex"), "auth.json"), "{}");
  await mkdir(resolver.providerDir("user_2", "codex"), { recursive: true });
  await writeFile(path.join(resolver.providerDir("user_2", "codex"), "auth.json"), "{}");
  const client: DockerCodexSessionClient = {
    async commandExists() {
      throw new Error("commandExists should not be called");
    },
    async getCodexCredentialMount() {
      return {
        readOnly: true,
        source: resolver.providerDir("user_2", "codex")
      };
    },
    async isContainerRunning() {
      return true;
    },
    async openCodex() {
      throw new Error("openCodex should not be called");
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client, secretsRoot });

  assert.deepEqual(
    await manager.start({
      agentSessionId: "session_1",
      containerId: "container_1",
      userId: "user_1",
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

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex session manager reports missing credential files", async () => {
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  await mkdir(resolver.providerDir("user_1", "codex"), { recursive: true });
  const client: DockerCodexSessionClient = {
    async commandExists() {
      throw new Error("commandExists should not be called");
    },
    async getCodexCredentialMount() {
      return {
        readOnly: true,
        source: resolver.providerDir("user_1", "codex")
      };
    },
    async isContainerRunning() {
      return true;
    },
    async openCodex() {
      throw new Error("openCodex should not be called");
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client, secretsRoot });

  assert.deepEqual(
    await manager.start({
      agentSessionId: "session_1",
      containerId: "container_1",
      userId: "user_1",
      workspaceId: "workspace_1"
    }),
    {
      error: {
        code: "CODEX_CREDENTIALS_NOT_FOUND",
        message: "Codex credentials were not found for this user."
      }
    }
  );

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex session manager returns typed process start failures", async () => {
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  await mkdir(resolver.providerDir("user_1", "codex"), { recursive: true });
  await writeFile(path.join(resolver.providerDir("user_1", "codex"), "auth.json"), "{}");
  const client: DockerCodexSessionClient = {
    async commandExists() {
      return true;
    },
    async getCodexCredentialMount() {
      return {
        readOnly: true,
        source: resolver.providerDir("user_1", "codex")
      };
    },
    async isContainerRunning() {
      return true;
    },
    async openCodex() {
      throw new Error("exec failed");
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client, secretsRoot });

  assert.deepEqual(
    await manager.start({
      agentSessionId: "session_1",
      containerId: "container_1",
      userId: "user_1",
      workspaceId: "workspace_1"
    }),
    {
      error: {
        code: "AGENT_SESSION_START_FAILED",
        message: "Failed to start Codex session."
      }
    }
  );
  assert.equal(manager.has("session_1"), false);

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex session manager returns workspace Codex diagnostics", async () => {
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  await mkdir(resolver.providerDir("user_1", "codex"), { recursive: true });
  await writeFile(path.join(resolver.providerDir("user_1", "codex"), "auth.json"), "{}");
  const client: DockerCodexSessionClient = {
    async commandExists() {
      return true;
    },
    async getCodexCredentialMount() {
      return {
        readOnly: true,
        source: resolver.providerDir("user_1", "codex")
      };
    },
    async isContainerRunning() {
      return true;
    },
    async openCodex() {
      throw new Error("openCodex should not be called");
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client, secretsRoot });
  const diagnostics = await manager.diagnostics({
    containerId: "container_1",
    userId: "user_1"
  });

  assert.deepEqual(
    diagnostics.checks.map((check) => [check.id, check.status]),
    [
      ["workspace-running", "OK"],
      ["workspace-codex-cli", "OK"],
      ["codex-credential-mount", "OK"],
      ["codex-credentials", "OK"]
    ]
  );

  await rm(secretsRoot, { force: true, recursive: true });
});

const createTempSecretsRoot = () => mkdtemp(path.join(os.tmpdir(), "sandpilot-codex-"));

test("codex session manager sanitizes token-shaped output", () => {
  assert.equal(
    sanitizeCodexSessionOutput('{"access_token":"secret","refresh_token":"secret"}'),
    "[redacted sensitive auth output]"
  );
  assert.equal(sanitizeCodexSessionOutput("Codex ready"), "Codex ready");
});
