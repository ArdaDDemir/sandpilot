import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Duplex } from "node:stream";
import { test } from "node:test";
import { promisify } from "node:util";
import type Docker from "dockerode";
import type { AgentChatReader } from "../agent-chat/agent-chat-reader.js";
import {
  AgentSessionManager,
  type AgentSessionProcess,
  type DockerAgentSessionClient,
  agentEndScript,
  createCodexHomePreparationScript,
  createDockerAgentSessionClient
} from "./agent-session-manager.js";
import { sanitizeAgentOutput } from "./agent-output.js";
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

const turn = () => new Promise((resolve) => setImmediate(resolve));

/** Records what runs in a container. A command that ends agents ends with `finish`. */
const createFakeDocker = () => {
  const runs: { finish: () => void; pidFiles: string | null; stream: Duplex }[] = [];
  const exec = async ({ Env }: { Env: string[] }) => {
    const [, pidFiles = null] =
      Env.map((entry) => entry.split("=")).find(([name]) => name === "SANDPILOT_AGENT_PID_FILES") ??
      [];

    return {
      start: async () => {
        // It never says that it has read its input.
        const stream = new Duplex({ read: () => undefined, write: () => undefined });
        runs.push({ finish: () => stream.push(null), pidFiles, stream });

        return stream;
      }
    };
  };

  return { docker: { getContainer: () => ({ exec }) } as unknown as Docker, runs };
};

const agentProcess = {
  command: ["codex"],
  containerId: "container_1",
  onClose: () => undefined,
  onData: async () => undefined,
  user: "agent",
  workingDir: "/workspace"
};

test("an agent starts when earlier ones in its container have ended", async () => {
  const { docker, runs } = createFakeDocker();
  const client = createDockerAgentSessionClient(docker);
  const agents = [client.openAgent(agentProcess), client.openAgent(agentProcess)];

  // What another runner left behind ends first, and only once.
  await turn();
  assert.deepEqual(
    runs.map(({ pidFiles }) => pidFiles),
    ["/tmp/sandpilot-*.pid /home/agent/.sandpilot/codex-home/*/sandpilot-*.pid"]
  );
  runs[0]?.finish();
  const [first] = await Promise.all(agents);
  assert.equal(runs.length, 3);

  void first?.close();
  const next = client.openAgent(agentProcess);
  await turn();
  assert.equal(runs.length, 4);
  assert.match(runs[3]?.pidFiles ?? "", /^\/tmp\/sandpilot-[0-9a-f-]{36}\.pid$/);
  runs[3]?.finish();
  await next;
  assert.equal(runs.length, 5);
});

test(
  "only the agents that wrote their files are ended",
  { skip: process.platform !== "linux" },
  async () => {
    const folder = await createTempSecretsRoot();
    const start = (name: string, isAgent: boolean) =>
      spawn("sh", ["-c", `echo $$ > "${folder}/${name}"; exec sleep 30`], {
        env: {
          ...process.env,
          ...(isAgent ? { SANDPILOT_AGENT_PID_FILE: `${folder}/${name}` } : {})
        }
      });
    const agent = start("sandpilot-a.pid", true);
    // Its process id is in the file of an agent that ended long ago.
    const other = start("sandpilot-b.pid", false);
    const ended = once(agent, "exit");

    while ((await readdir(folder)).length < 2) {
      await turn();
    }

    await promisify(execFile)("sh", ["-c", agentEndScript], {
      env: { ...process.env, SANDPILOT_AGENT_PID_FILES: `${folder}/sandpilot-*.pid ${folder}/none-*` }
    });

    assert.deepEqual(await ended, [null, "SIGTERM"]);
    assert.equal(other.exitCode, null);
    assert.equal(other.signalCode, null);
    assert.deepEqual(await readdir(folder), []);
    other.kill();
    await rm(folder, { force: true, recursive: true });
  }
);

test("an agent waits while its output is drawn, and input that it does not read is dropped", async () => {
  const { docker, runs } = createFakeDocker();
  const client = createDockerAgentSessionClient(docker);
  const seen: string[] = [];
  let drawn = () => {};
  const opening = client.openAgent({
    ...agentProcess,
    onData: (data) => {
      seen.push(data);
      return new Promise((resolve) => (drawn = resolve));
    }
  });
  await turn();
  runs[0]?.finish();
  const agent = await opening;
  const stream = runs[1]!.stream;

  stream.push("one");
  await turn();
  stream.push("two");
  await turn();
  assert.deepEqual(seen, ["one"]);
  drawn();
  await turn();
  assert.deepEqual(seen, ["one", "two"]);

  agent.write("x".repeat(1_000_000));
  agent.write("more");
  assert.equal(stream.writableLength, 1_000_000);
});

test("codex session manager copies the login of the account to a writable CODEX_HOME", async () => {
  const process = new FakeAgentProcess();
  const calls: unknown[] = [];
  const prepareCalls: unknown[] = [];
  const client: DockerAgentSessionClient = {
    async commandExists() {
      return true;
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
    accountId: null,
    agentSessionId: "session_1",
    containerId: "container_1",
    credential: null,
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
    ["codex", "-c", 'sandbox_mode="danger-full-access"', "--no-alt-screen"]
  );
  assert.equal(
    (calls[0] as { codexHome: string }).codexHome,
    "/home/agent/.sandpilot/codex-home/session_1"
  );
  assert.deepEqual(
    prepareCalls[0],
    {
      containerId: "container_1",
      login: "{}",
      writableCodexHome: "/home/agent/.sandpilot/codex-home/session_1"
    }
  );

  await rm(secretsRoot, { force: true, recursive: true });
});

test("codex home preparation trusts the managed workspace directory", () => {
  const script = createCodexHomePreparationScript();

  assert.match(script, /\[projects\."\/workspace"\]/);
  assert.match(script, /trust_level = "trusted"/);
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
    accountId: null,
    agentSessionId: "session_1",
    containerId: "container_1",
    credential: null,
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
      data: "Codex ready"
    }
  ]);

  unsubscribe();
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
    accountId: null,
    agentSessionId: "session_1",
    containerId: "container_1",
    credential: null,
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
    async isContainerRunning() {
      return true;
    },
    async openAgent() {
      return process;
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client, secretsRoot });

  await manager.startCodex({
    accountId: null,
    agentSessionId: "session_1",
    containerId: "container_1",
    credential: null,
    userId: "user_1",
    workspaceId: "workspace_1"
  });
  manager.resize("session_1", 120, 32);

  assert.deepEqual(process.resizes, [
    { cols: 120, rows: 40 },
    { cols: 120, rows: 32 }
  ]);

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
      accountId: null,
    agentSessionId: "session_1",
      containerId: "container_1",
    credential: null,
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

test("codex session manager reports stopped workspace containers", async () => {
  const client: DockerAgentSessionClient = {
    async commandExists() {
      throw new Error("commandExists should not be called");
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
      accountId: null,
    agentSessionId: "session_1",
      containerId: "container_1",
    credential: null,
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

test("codex session manager returns typed process start failures", async () => {
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  await mkdir(resolver.providerDir("user_1", "codex"), { recursive: true });
  await writeFile(path.join(resolver.providerDir("user_1", "codex"), "auth.json"), "{}");
  const client: DockerAgentSessionClient = {
    async commandExists() {
      return true;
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
      accountId: null,
    agentSessionId: "session_1",
      containerId: "container_1",
    credential: null,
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
  const client: DockerAgentSessionClient = {
    async commandExists() {
      return true;
    },
    async isContainerRunning() {
      return true;
    },
    async openAgent() {
      throw new Error("openAgent should not be called");
    }
  };
  const manager = new AgentSessionManager({ dockerClient: client });
  const diagnostics = await manager.diagnostics({
    containerId: "container_1"
  });

  assert.deepEqual(
    diagnostics.checks.map((check) => [check.id, check.status]),
    [
      ["workspace-running", "OK"],
      ["workspace-codex-cli", "OK"]
    ]
  );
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
  const manager = new AgentSessionManager({
    dockerClient: {
      async commandExists() {
        return true;
      },
      async isContainerRunning() {
        return true;
      },
      async openAgent(input) {
        closeCallbacks.push(input.onClose);
        return new FakeAgentProcess();
      },
    },
    secretsRoot
  });
  const session = {
    accountId: null,
    agentSessionId: "session_1",
    containerId: "container_1",
    credential: null,
    userId: "user_1",
    workspaceId: "workspace_1"
  };

  await manager.startCodex(session);
  manager.stop("session_1");
  await manager.startCodex({ ...session, resume: true });
  closeCallbacks[0]?.();
  assert.equal(manager.has("session_1"), true);
  closeCallbacks[1]?.();
  assert.equal(manager.has("session_1"), false);

  await rm(secretsRoot, { force: true, recursive: true });
});

test(
  "Codex keeps a login that it refreshed, until the session gets another account",
  { skip: process.platform !== "linux" },
  async () => {
    const home = await createTempSecretsRoot();
    const login = () => readFile(path.join(home, "auth.json"), "utf8");
    const prepare = (value: string) =>
      execFileSync("sh", ["-c", createCodexHomePreparationScript()], {
        env: { ...process.env, SANDPILOT_CODEX_HOME: home, SANDPILOT_CODEX_LOGIN: value }
      });

    await writeFile(path.join(home, "conversation"), "history");
    prepare("first");
    assert.equal(await login(), "first");
    await writeFile(path.join(home, "auth.json"), "refreshed");
    prepare("first");
    assert.equal(await login(), "refreshed");
    prepare("second");
    assert.equal(await login(), "second");
    prepare("");
    assert.deepEqual((await readdir(home)).sort(), ["config.toml", "conversation"]);
    assert.equal((await readFile(path.join(home, "config.toml"), "utf8")).match(/trusted/g)?.length, 1);

    await rm(home, { force: true, recursive: true });
  }
);

test("each Codex account has its own login, and a missing one does not start", async () => {
  const secretsRoot = await createTempSecretsRoot();
  const resolver = createSecretPathResolver({ secretsRoot });
  const logins: Array<string | null> = [];
  const store = async (accountId: string | null, login: string) => {
    const directory = resolver.codexDir("user_1", accountId);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "auth.json"), login);
  };
  await store(null, "old");
  await store("account_2", "second");
  const manager = new AgentSessionManager({
    dockerClient: {
      async commandExists() {
        return true;
      },
      async isContainerRunning() {
        return true;
      },
      async openAgent() {
        return new FakeAgentProcess();
      },
      async prepareCodexHome({ login }) {
        logins.push(login);
      }
    },
    secretsRoot
  });
  const start = async (accountId: string | null, userId = "user_1") => {
    const result = await manager.startCodex({
      accountId,
      agentSessionId: "session_1",
      containerId: "container_1",
      credential: null,
      userId,
      workspaceId: "workspace_1"
    });
    manager.stop("session_1");
    return "error" in result ? result.error.code : result.status;
  };

  assert.equal(await start(null), "RUNNING");
  assert.equal(await start("account_2"), "RUNNING");
  assert.equal(await start("account_3"), "CODEX_CREDENTIALS_NOT_FOUND");
  assert.equal(await start("account_2", "user_2"), "CODEX_CREDENTIALS_NOT_FOUND");
  assert.deepEqual(logins, ["old", "second"]);

  await rm(secretsRoot, { force: true, recursive: true });
});

const agentRequest = {
  agentSessionId: "session_1",
  containerId: "container_1",
  credential: { apiKey: "test-key-0123456789-abcdefghijklmnop", modelProvider: "anthropic" as const },
  provider: "CLAUDE" as const,
  providerSessionId: "550e8400-e29b-41d4-a716-446655440000",
  workspaceId: "workspace_1"
};

const createAgentManager = (
  overrides: Partial<DockerAgentSessionClient> = {},
  readChat?: AgentChatReader
) => {
  const opened: Array<Parameters<DockerAgentSessionClient["openAgent"]>[0]> = [];
  const processes: FakeAgentProcess[] = [];
  const access = { open: 0 };
  const manager = new AgentSessionManager({
    readChat,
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
      async isContainerRunning() {
        return true;
      },
      async openAgent(input) {
        opened.push(input);
        processes.push(new FakeAgentProcess());
        return processes.at(-1)!;
      },
      ...overrides
    }
  });

  return { access, manager, opened, processes };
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

test("only one agent can start in a folder, also at the same moment", async () => {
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

test("Codex with an API key gets neither the key nor a login", async () => {
  const prepared: Array<string | null> = [];
  const { access, manager, opened } = createAgentManager({
    async prepareCodexHome({ login }) {
      prepared.push(login);
    }
  });
  const request = {
    accountId: "account_1",
    agentSessionId: "session_1",
    containerId: "container_1",
    credential: { apiKey: agentRequest.credential.apiKey, modelProvider: "openai" as const },
    userId: "user_1",
    workspaceId: "workspace_1"
  };

  assert.equal("error" in (await manager.startCodex(request)), false);
  assert.deepEqual(prepared, [null]);
  assert.ok(
    opened[0]?.command.includes('model_providers.sandpilot.base_url="http://gateway/v1"')
  );
  assert.equal(JSON.stringify(opened[0]).includes("test-key"), false);
  opened[0]?.onClose();
  assert.equal(access.open, 0);

  const wrong = await manager.startCodex({ ...request, credential: agentRequest.credential });
  assert.equal("error" in wrong && wrong.error.code, "AGENT_SESSION_START_FAILED");
});

const question = [
  "─".repeat(120),
  " Do you want to proceed?",
  " ❯ 1. Yes",
  "   2. No",
  "",
  " esc to cancel"
].join("\r\n");

test("agents work next to each other, each in a folder of its own", async () => {
  const { manager, opened, processes } = createAgentManager();
  const start = (agentSessionId: string, worktree?: string) =>
    manager.start({ ...agentRequest, agentSessionId, prompt: "Fix it", worktree });

  for (const [id, worktree] of [["session_1"], ["session_2", "fix-a"], ["session_3", "fix-b"]]) {
    assert.equal("error" in (await start(id!, worktree)), false);
  }

  assert.deepEqual(
    opened.map(({ workingDir }) => workingDir),
    [
      "/workspace",
      "/workspace/.sandpilot/worktrees/fix-a",
      "/workspace/.sandpilot/worktrees/fix-b"
    ]
  );
  assert.equal(opened[1]?.command.at(-1), "Fix it");

  const second = await start("session_4", "fix-a");
  const unsafe = await start("session_5", "../fix");
  assert.equal("error" in second && second.error.code, "AGENT_SESSION_ALREADY_RUNNING");
  assert.equal("error" in unsafe && unsafe.error.code, "AGENT_SESSION_START_FAILED");

  // The first characters turn on the mode for pasted text, as agents do when they start.
  const input = `${"─".repeat(40)}\r\n❯ `;
  opened[0]?.onData(`\u001b[?2004h✻ Cooking… (3s · esc to interrupt)\r\n${input}`);
  opened[1]?.onData(question);
  assert.deepEqual(await manager.activities("workspace_1"), {
    activities: { session_1: "WORKING", session_2: "ASKING", session_3: "WORKING" }
  });
  assert.deepEqual(await manager.activities("workspace_2"), { activities: {} });

  // A prompt goes to one agent only, and an agent that asks gets none.
  const refused = await manager.prompt({ agentSessionId: "session_2", prompt: "Hello" });
  assert.equal("error" in refused && refused.error.code, "AGENT_QUESTION_OPEN");
  await manager.prompt({ agentSessionId: "session_1", prompt: "Hello" });
  // No Enter follows, because this agent does not show what is typed.
  assert.deepEqual(processes.map(({ input }) => input), ["Hello ", "", ""]);

  assert.equal(manager.isWorkingIn("container_1", "fix-a"), true);
  manager.stop("session_2");
  assert.equal(processes[1]?.closed, true);
  assert.equal(manager.isWorkingIn("container_1", "fix-a"), false);
  assert.equal(manager.isWorkingIn("container_2", "fix-b"), false);
  assert.equal("error" in (await start("session_4", "fix-a")), false);

  const stopped = await manager.prompt({ agentSessionId: "session_2", prompt: "Hello" });
  assert.equal("error" in stopped && stopped.error.code, "AGENT_SESSION_NOT_RUNNING");

  await manager.stopAll();
  assert.ok(processes.every(({ closed }) => closed));
  assert.equal(manager.has("session_1"), false);
});

test("the conversation comes with the state of the agent, also after its end", async () => {
  const requests: unknown[] = [];
  const conversation = { cursor: "a:1", entries: [], reset: true, truncated: false };
  let isBroken = false;
  let isRunning = true;
  const { manager, opened, processes } = createAgentManager(
    { isContainerRunning: async () => isRunning },
    async (request) => {
      requests.push(request);

      if (isBroken) {
        throw new Error("no such container");
      }

      return conversation;
    }
  );
  const request = {
    agentSessionId: "session_1",
    containerId: "container_1",
    cursor: "a:0",
    provider: "CLAUDE" as const,
    providerSessionId: agentRequest.providerSessionId
  };

  await manager.start(agentRequest);
  opened[0]?.onData(question);
  const asking = await manager.chat(request);

  assert.ok(!("error" in asking));
  assert.equal(asking.activity, "ASKING");
  assert.equal(asking.question?.details, "Do you want to proceed?");
  assert.deepEqual(requests, [
    {
      codexHome: "/home/agent/.sandpilot/codex-home/session_1",
      containerId: "container_1",
      conversation: agentRequest.providerSessionId,
      cursor: "a:0",
      provider: "CLAUDE"
    }
  ]);

  const answer = manager.answer({
    agentSessionId: "session_1",
    option: 1,
    questionId: asking.question?.id ?? ""
  });
  setTimeout(() => opened[0]?.onData("\u001b[2J\u001b[H✻ Done"), 60);
  assert.deepEqual(await answer, { status: "SENT" });
  assert.equal(processes[0]?.input, "2");

  opened[0]?.onClose();
  assert.deepEqual(await manager.chat(request), {
    ...conversation,
    activity: null,
    question: null
  });

  isBroken = true;
  const unreadable = await manager.chat(request);
  isRunning = false;
  const offline = await manager.chat(request);
  assert.equal("error" in unreadable && unreadable.error.code, "AGENT_CHAT_UNAVAILABLE");
  assert.equal("error" in offline && offline.error.code, "WORKSPACE_NOT_RUNNING");
});
