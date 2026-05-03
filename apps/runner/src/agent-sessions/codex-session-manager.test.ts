import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  CodexSessionManager,
  type CodexSessionProcess,
  type DockerCodexSessionClient,
  createCodexHomePreparationScript,
  normalizeMountPathForComparison,
  sanitizeCodexSessionOutput
} from "./codex-session-manager.js";
import { createSecretPathResolver } from "../secrets/secret-paths.js";

class FakeCodexProcess implements CodexSessionProcess {
  closed = false;
  input = "";
  resizes: Array<{ cols: number; rows: number }> = [];

  close() {
    this.closed = true;
  }

  resize(cols: number, rows: number) {
    this.resizes.push({ cols, rows });
  }

  write(data: string) {
    this.input += data;
  }
}

test("codex session manager copies mounted credentials to a writable CODEX_HOME", async () => {
  const process = new FakeCodexProcess();
  const calls: unknown[] = [];
  const prepareCalls: unknown[] = [];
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
    },
    async prepareCodexHome(input) {
      prepareCalls.push(input);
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
    ["codex", "--no-alt-screen"]
  );
  assert.equal(
    (calls[0] as { codexHome: string }).codexHome,
    "/home/agent/.sandpilot/codex-home/session_1"
  );
  assert.deepEqual(
    prepareCalls[0],
    {
      containerId: "container_1",
      sourceCodexHome: "/home/agent/.sandpilot/provider-auth/codex",
      user: "agent",
      writableCodexHome: "/home/agent/.sandpilot/codex-home/session_1"
    }
  );

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex session manager starts Codex with a resume id", async () => {
  const calls: unknown[] = [];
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
    async openCodex(input) {
      calls.push(input);
      return new FakeCodexProcess();
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client, secretsRoot });

  await manager.start({
    agentSessionId: "session_1",
    containerId: "container_1",
    resumeProviderSessionId: "019decfd-a722-7570-bb9c-bd51b394663d",
    userId: "user_1",
    workspaceId: "workspace_1"
  });

  assert.deepEqual(
    (calls[0] as { command: string[] }).command,
    [
      "codex",
      "resume",
      "019decfd-a722-7570-bb9c-bd51b394663d",
      "--no-alt-screen"
    ]
  );

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex home preparation trusts the managed workspace directory", () => {
  const script = createCodexHomePreparationScript();

  assert.match(script, /\[projects\."\/workspace"\]/);
  assert.match(script, /trust_level = "trusted"/);
  assert.match(script, /chown -R "\$SANDPILOT_CODEX_USER:\$SANDPILOT_CODEX_USER"/);
});

test("codex session manager replays startup output to late stream subscribers", async () => {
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
    async openCodex(input) {
      input.onData("\u001b[6nCodex ready");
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

  const messages: unknown[] = [];
  const unsubscribe = manager.subscribe("session_1", (message) => {
    messages.push(message);
  });

  assert.deepEqual(messages, [
    {
      type: "connected"
    },
    {
      type: "output",
      data: "\u001b[6nCodex ready"
    }
  ]);

  unsubscribe();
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

test("codex session manager reports in-memory session status", async () => {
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

  assert.deepEqual(manager.status("session_1"), {
    status: "STOPPED"
  });

  await manager.start({
    agentSessionId: "session_1",
    containerId: "container_1",
    userId: "user_1",
    workspaceId: "workspace_1"
  });

  assert.deepEqual(manager.status("session_1"), {
    status: "RUNNING"
  });

  manager.stop("session_1");

  assert.deepEqual(manager.status("session_1"), {
    status: "STOPPED"
  });

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex session manager forwards terminal resizes to Codex process", async () => {
  const process = new FakeCodexProcess();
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
      return process;
    }
  };
  const manager = new CodexSessionManager({ dockerClient: client, secretsRoot });

  await manager.start({
    agentSessionId: "session_1",
    containerId: "container_1",
    userId: "user_1",
    workspaceId: "workspace_1"
  });
  manager.resize("session_1", 120, 32);

  assert.deepEqual(process.resizes, [{ cols: 120, rows: 32 }]);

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

test("codex session manager accepts Docker Desktop translated Windows mount paths", async () => {
  assert.equal(
    normalizeMountPathForComparison(
      "/run/desktop/mnt/host/c/Users/Administrator/Desktop/Projects/sandpilot/apps/runner/.sandpilot/secrets/users/user_hash/codex"
    ),
    normalizeMountPathForComparison(
      "C:\\Users\\Administrator\\Desktop\\Projects\\sandpilot\\apps\\runner\\.sandpilot\\secrets\\users\\user_hash\\codex"
    )
  );
  assert.equal(
    normalizeMountPathForComparison(
      "/host_mnt/c/Users/Administrator/Desktop/Projects/sandpilot/apps/runner/.sandpilot/secrets/users/user_hash/codex"
    ),
    normalizeMountPathForComparison(
      "C:\\Users\\Administrator\\Desktop\\Projects\\sandpilot\\apps\\runner\\.sandpilot\\secrets\\users\\user_hash\\codex"
    )
  );
});

test("codex session manager starts when Docker reports the mounted path in Docker Desktop format", { skip: process.platform !== "win32" }, async () => {
  const process = new FakeCodexProcess();
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  const expectedCodexDir = resolver.providerDir("user_1", "codex");
  await mkdir(expectedCodexDir, { recursive: true });
  await writeFile(path.join(expectedCodexDir, "auth.json"), "{}");
  const dockerSource = expectedCodexDir
    .replace(/^([A-Za-z]):\\/, (_match, drive: string) => {
      return `/run/desktop/mnt/host/${drive.toLowerCase()}/`;
    })
    .replaceAll("\\", "/");
  const client: DockerCodexSessionClient = {
    async commandExists() {
      return true;
    },
    async getCodexCredentialMount() {
      return {
        readOnly: true,
        source: dockerSource
      };
    },
    async isContainerRunning() {
      return true;
    },
    async openCodex() {
      return process;
    }
  };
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

  await rm(secretsRoot, { force: true, recursive: true });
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
  assert.equal(sanitizeCodexSessionOutput("\u001b[2JCodex ready"), "\u001b[2JCodex ready");
  assert.equal(sanitizeCodexSessionOutput("\u001b]10;?\u001b\\"), "");
  assert.equal(sanitizeCodexSessionOutput("Codex ready"), "Codex ready");
});
