import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  AgentSessionManager,
  type AgentSessionProcess,
  type DockerAgentSessionClient,
  createCodexHomePreparationScript,
  normalizeMountPathForComparison,
  sanitizeAgentOutput
} from "./agent-session-manager.js";
import { createSecretPathResolver } from "../secrets/secret-paths.js";

class FakeAgentProcess implements AgentSessionProcess {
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
  const process = new FakeAgentProcess();
  const calls: unknown[] = [];
  const prepareCalls: unknown[] = [];
  const client: DockerAgentSessionClient = {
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
    async openAgent(input) {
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
  const manager = new AgentSessionManager({
    dockerClient: client,
    secretsRoot
  });
  const started = await manager.startCodex({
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
      resume: false,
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
  const client: DockerAgentSessionClient = {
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
    async openAgent(input) {
      calls.push(input);
      return new FakeAgentProcess();
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client, secretsRoot });

  await manager.startCodex({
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
  const client: DockerAgentSessionClient = {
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
    async openAgent(input) {
      input.onData("\u001b[6nCodex ready");
      return new FakeAgentProcess();
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client, secretsRoot });

  await manager.startCodex({
    agentSessionId: "session_1",
    containerId: "container_1",
    userId: "user_1",
    workspaceId: "workspace_1"
  });

  const messages: unknown[] = [];
  const unsubscribe = manager.subscribe("session_1", ({ seq, ...message }) => {
    assert.equal(typeof seq, message.type === "output" ? "number" : "undefined");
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
  const client: DockerAgentSessionClient = {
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
    async openAgent() {
      return new FakeAgentProcess();
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client, secretsRoot });
  await manager.startCodex({
    agentSessionId: "session_1",
    containerId: "container_1",
    userId: "user_1",
    workspaceId: "workspace_1"
  });
  const second = await manager.startCodex({
    agentSessionId: "session_2",
    containerId: "container_1",
    userId: "user_1",
    workspaceId: "workspace_1"
  });

  assert.deepEqual(second, {
    error: {
      code: "AGENT_SESSION_ALREADY_RUNNING",
      message: "An agent session is already running for this workspace"
    }
  });

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex session manager reports in-memory session status", async () => {
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  await mkdir(resolver.providerDir("user_1", "codex"), { recursive: true });
  await writeFile(path.join(resolver.providerDir("user_1", "codex"), "auth.json"), "{}");
  const client: DockerAgentSessionClient = {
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
    async openAgent() {
      return new FakeAgentProcess();
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client, secretsRoot });

  assert.deepEqual(manager.status("session_1"), {
    status: "STOPPED"
  });

  await manager.startCodex({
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
  const process = new FakeAgentProcess();
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  await mkdir(resolver.providerDir("user_1", "codex"), { recursive: true });
  await writeFile(path.join(resolver.providerDir("user_1", "codex"), "auth.json"), "{}");
  const client: DockerAgentSessionClient = {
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
    async openAgent() {
      return process;
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client, secretsRoot });

  await manager.startCodex({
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
  const client: DockerAgentSessionClient = {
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
    async openAgent() {
      throw new Error("openAgent should not be called");
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client, secretsRoot });

  assert.deepEqual(
    await manager.startCodex({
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
  const client: DockerAgentSessionClient = {
    async commandExists() {
      return true;
    },
    async getCodexCredentialMount() {
      return null;
    },
    async isContainerRunning() {
      return true;
    },
    async openAgent() {
      throw new Error("openAgent should not be called");
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client });

  assert.deepEqual(
    await manager.startCodex({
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
  const process = new FakeAgentProcess();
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
  const client: DockerAgentSessionClient = {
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
    async openAgent() {
      return process;
    }
  };
  const manager = new AgentSessionManager({
    dockerClient: client,
    secretsRoot
  });
  const started = await manager.startCodex({
    agentSessionId: "session_1",
    containerId: "container_1",
    userId: "user_1",
    workspaceId: "workspace_1"
  });

  assert.equal("error" in started, false);

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex session manager reports stopped workspace containers", async () => {
  const client: DockerAgentSessionClient = {
    async commandExists() {
      throw new Error("commandExists should not be called");
    },
    async getCodexCredentialMount() {
      throw new Error("getCodexCredentialMount should not be called");
    },
    async isContainerRunning() {
      return false;
    },
    async openAgent() {
      throw new Error("openAgent should not be called");
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client });

  assert.deepEqual(
    await manager.startCodex({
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
  const client: DockerAgentSessionClient = {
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
    async openAgent() {
      throw new Error("openAgent should not be called");
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client, secretsRoot });

  assert.deepEqual(
    await manager.startCodex({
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
  const client: DockerAgentSessionClient = {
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
    async openAgent() {
      throw new Error("openAgent should not be called");
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client, secretsRoot });

  assert.deepEqual(
    await manager.startCodex({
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
  const client: DockerAgentSessionClient = {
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
    async openAgent() {
      throw new Error("exec failed");
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client, secretsRoot });

  assert.deepEqual(
    await manager.startCodex({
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
  const client: DockerAgentSessionClient = {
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
    async openAgent() {
      throw new Error("openAgent should not be called");
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client, secretsRoot });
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

test("codex session manager redacts credentials and keeps ordinary code", () => {
  assert.equal(
    sanitizeAgentOutput('{"access_token":"abc","refresh_token":"def"}'),
    '{"access_token":"[redacted]","refresh_token":"[redacted]"}'
  );
  assert.equal(
    sanitizeAgentOutput(`Authorization: Bearer ${"a".repeat(24)}`),
    "Authorization: Bearer [redacted]"
  );
  assert.equal(sanitizeAgentOutput(`key ghp_${"a".repeat(36)}`), "key [redacted]");

  for (const output of [
    "\u001b[2JCodex ready",
    'AUTH_SECRET="$auth_secret"',
    "const api_key = process.env.API_KEY;",
    "read auth.json and refresh_token"
  ]) {
    assert.equal(sanitizeAgentOutput(output), output);
  }

  assert.equal(sanitizeAgentOutput("\u001b]10;?\u001b\\"), "");
});

test("a stopped process that closes late does not end the resumed session", async () => {
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  await mkdir(resolver.providerDir("user_1", "codex"), { recursive: true });
  await writeFile(path.join(resolver.providerDir("user_1", "codex"), "auth.json"), "{}");
  const closeCallbacks: Array<() => void> = [];
  const resumed: boolean[] = [];
  const manager = new AgentSessionManager({
    dockerClient: {
      async commandExists() {
        return true;
      },
      async getCodexCredentialMount() {
        return { readOnly: true, source: resolver.providerDir("user_1", "codex") };
      },
      async isContainerRunning() {
        return true;
      },
      async openAgent(input) {
        closeCallbacks.push(input.onClose);
        return new FakeAgentProcess();
      },
      async prepareCodexHome(input) {
        resumed.push(input.resume);
      }
    },
    secretsRoot
  });
  const session = {
    agentSessionId: "session_1",
    containerId: "container_1",
    userId: "user_1",
    workspaceId: "workspace_1"
  };

  await manager.startCodex(session);
  manager.stop("session_1");
  await manager.startCodex({ ...session, resumeProviderSessionId: "provider_session" });
  closeCallbacks[0]?.();
  assert.equal(manager.has("session_1"), true);
  closeCallbacks[1]?.();
  assert.equal(manager.has("session_1"), false);
  assert.deepEqual(resumed, [false, true]);

  await rm(secretsRoot, { force: true, recursive: true });
});

test(
  "resuming keeps the Codex conversation and a new session starts clean",
  { skip: process.platform !== "linux" },
  async () => {
    const root = await createTempSecretsRoot();
    const home = path.join(root, "home");
    const source = path.join(root, "source");
    await mkdir(source);
    await mkdir(home);
    await writeFile(path.join(source, "auth.json"), "{}");
    await writeFile(path.join(home, "conversation"), "history");
    const prepare = (resume: string) =>
      execFileSync("sh", ["-c", createCodexHomePreparationScript()], {
        env: {
          ...process.env,
          SANDPILOT_CODEX_HOME: home,
          SANDPILOT_CODEX_RESUME: resume,
          SANDPILOT_CODEX_SOURCE: source,
          SANDPILOT_CODEX_USER: String(process.getuid?.())
        }
      });

    prepare("1");
    assert.deepEqual((await readdir(home)).sort(), ["auth.json", "config.toml", "conversation"]);
    prepare("0");
    assert.deepEqual((await readdir(home)).sort(), ["auth.json", "config.toml"]);

    await rm(root, { force: true, recursive: true });
  }
);

const agentRequest = {
  agentSessionId: "session_1",
  containerId: "container_1",
  credential: { apiKey: "test-key-0123456789-abcdefghijklmnop", modelProvider: "anthropic" as const },
  provider: "CLAUDE" as const,
  providerSessionId: "550e8400-e29b-41d4-a716-446655440000",
  workspaceId: "workspace_1"
};

const createAgentManager = (
  overrides: Partial<DockerAgentSessionClient> = {}
) => {
  const opened: Array<Parameters<DockerAgentSessionClient["openAgent"]>[0]> = [];
  const access = { open: 0 };
  const manager = new AgentSessionManager({
    async openModelAccess() {
      access.open += 1;
      return {
        baseUrl: "http://gateway",
        release: () => {
          access.open -= 1;
        }
      };
    },
    dockerClient: {
      async commandExists() {
        return true;
      },
      async getCodexCredentialMount() {
        throw new Error("only Codex uses the mount");
      },
      async isContainerRunning() {
        return true;
      },
      async openAgent(input) {
        opened.push(input);
        return new FakeAgentProcess();
      },
      ...overrides
    }
  });

  return { access, manager, opened };
};

test("an agent never receives its key and never prints it", async () => {
  const { manager, opened } = createAgentManager();
  const messages: string[] = [];

  assert.deepEqual(await manager.start(agentRequest), {
    processId: "session_1",
    status: "RUNNING"
  });
  manager.subscribe("session_1", (message) => messages.push(JSON.stringify(message)));
  opened[0]?.onData("key: test-key-0123456789-abcdefghijklmnop");
  opened[0]?.onData("sk-...6789-abcdefghijklmnop");

  assert.ok(opened[0]?.env?.includes("ANTHROPIC_BASE_URL=http://gateway"));
  assert.equal(opened[0]?.codexHome, undefined);
  assert.equal(JSON.stringify(opened[0]).includes("test-key"), false);
  assert.equal(messages.join("").includes("test-key"), false);
  assert.equal(messages.join("").includes("abcdefghijklmnop"), false);
});

test("access to the model ends with the session, and when it does not start", async () => {
  const { access, manager, opened } = createAgentManager();

  await manager.start(agentRequest);
  assert.equal(access.open, 1);
  opened[0]?.onClose();
  assert.equal(access.open, 0);

  const failing = createAgentManager({
    async openAgent() {
      throw new Error("Docker is gone");
    }
  });

  assert.equal("error" in (await failing.manager.start(agentRequest)), true);
  assert.equal(failing.access.open, 0);
});

test("only one agent session can start per workspace, also at the same moment", async () => {
  const { manager, opened } = createAgentManager();
  const results = await Promise.all([
    manager.start(agentRequest),
    manager.start({ ...agentRequest, agentSessionId: "session_2" })
  ]);

  assert.equal(opened.length, 1);
  assert.equal(
    results.filter(
      (result) => "error" in result && result.error.code === "AGENT_SESSION_ALREADY_RUNNING"
    ).length,
    1
  );
});

test("a failed start does not block the next one", async () => {
  let installed = false;
  const { manager } = createAgentManager({
    async commandExists() {
      return installed;
    }
  });
  const failed = await manager.start(agentRequest);

  assert.equal("error" in failed && failed.error.code, "AGENT_CLI_NOT_FOUND");
  installed = true;
  assert.equal("error" in (await manager.start(agentRequest)), false);
});
