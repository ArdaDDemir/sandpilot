import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { agentLaunchFor, codexLaunchFor } from "./agent-commands.js";

const sessionId = "550e8400-e29b-41d4-a716-446655440000";
const isWindows = process.platform === "win32";

const launchClaude = (options: { loginProfile?: string; prompt?: string } = {}) =>
  agentLaunchFor({
    ...options,
    modelProvider: null,
    provider: "CLAUDE",
    providerSessionId: sessionId
  })!;

/** A home directory with a program that only prints its arguments. */
const createFakeHome = async (binary: string) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "sandpilot-agent-"));
  await writeFile(path.join(home, binary), '#!/bin/sh\necho "$@"\n');
  await chmod(path.join(home, binary), 0o755);

  return {
    home,
    run: ([command = "", ...args]: string[], env: NodeJS.ProcessEnv = {}) =>
      execFileSync(command, args, {
        encoding: "utf8",
        env: { ...env, HOME: home, PATH: `${home}:${process.env.PATH}` }
      }).trim()
  };
};

test("OpenCode uses only the connected provider and ignores repository settings", () => {
  const launch = agentLaunchFor({
    modelProvider: "openrouter",
    prompt: "--help me",
    provider: "OPENCODE",
    providerSessionId: "ses_1"
  });
  const env = launch?.env("http://gateway") ?? [];
  const setting = env.find((item) => item.startsWith("OPENCODE_CONFIG_CONTENT="));
  const config = JSON.parse(setting?.slice(setting.indexOf("=") + 1) ?? "");

  assert.equal(launch?.command.at(-1), "--prompt=--help me");
  assert.ok(env.includes("OPENCODE_CONFIG_PROJECT_DISABLE=1"));
  assert.deepEqual(config.enabled_providers, ["openrouter"]);
  assert.equal(config.provider.openrouter.options.baseURL, "http://gateway/api/v1");
});

test("OpenCode does not start without a key, Claude Code can sign in itself", () => {
  assert.equal(
    agentLaunchFor({ modelProvider: null, provider: "OPENCODE", providerSessionId: "ses_1" }),
    null
  );
  assert.deepEqual(launchClaude().env(null), ["DISABLE_AUTOUPDATER=1"]);
});

test("unsafe session ids and unknown model providers are refused", () => {
  const claude = { modelProvider: null, provider: "CLAUDE" } as const;

  for (const input of [
    { ...claude, providerSessionId: "--dangerously-skip-permissions" },
    { ...claude, providerSessionId: "../x" },
    { ...claude, loginProfile: "../x", providerSessionId: sessionId },
    { modelProvider: "other" as never, provider: "OPENCODE", providerSessionId: "ses_1" } as const
  ]) {
    assert.equal(agentLaunchFor(input), null);
  }
});

test(
  "Claude Code resumes a stored conversation and otherwise starts one",
  { skip: isWindows },
  async () => {
    const { home, run: runCommand } = await createFakeHome("claude");
    const project = path.join(home, ".claude", "projects", "-workspace");
    const run = (env?: NodeJS.ProcessEnv) =>
      runCommand(launchClaude().command, env).split(" ").slice(0, 2).join(" ");
    const secondAccount = path.join(home, ".claude-accounts", "second");

    assert.equal(run(), `--session-id ${sessionId}`);
    assert.match(runCommand(launchClaude({ prompt: "--version or not" }).command), /-- --version or not$/);
    await mkdir(project, { recursive: true });
    await writeFile(path.join(project, `${sessionId}.jsonl`), "{}");
    assert.equal(run(), `--resume ${sessionId}`);

    // Another account sees the same conversations.
    for (let start = 0; start < 2; start += 1) {
      assert.equal(run({ CLAUDE_CONFIG_DIR: secondAccount }), `--resume ${sessionId}`);
    }

    // After /clear, the hook has written down a new conversation.
    const conversation = path.join(home, ".claude", "sandpilot", sessionId);
    await writeFile(conversation, '{"session_id":"1e66d6a1-4750-4689-aa32-9224d9ff470f","cwd":"/"}');
    assert.equal(run(), `--resume ${sessionId}`);
    await writeFile(path.join(project, "1e66d6a1-4750-4689-aa32-9224d9ff470f.jsonl"), "{}");
    assert.equal(run(), "--resume 1e66d6a1-4750-4689-aa32-9224d9ff470f");
    assert.ok(
      await stat(path.join(secondAccount, "projects", "-workspace", `${sessionId}.jsonl`))
    );

    await rm(home, { force: true, recursive: true });
  }
);

test(
  "Claude Code leaves out its first pages when it has a key",
  { skip: isWindows },
  async () => {
    const { home, run } = await createFakeHome("claude");
    const configuration = path.join(home, ".claude.json");
    const { command } = launchClaude();

    run(command);
    await assert.rejects(readFile(configuration), { code: "ENOENT" });
    run(command, { ANTHROPIC_AUTH_TOKEN: "placeholder" });
    assert.deepEqual(JSON.parse(await readFile(configuration, "utf8")), {
      hasCompletedOnboarding: true,
      theme: "dark"
    });

    await writeFile(configuration, '{"theme":"light"}');
    run(command, { ANTHROPIC_AUTH_TOKEN: "placeholder" });
    assert.equal(await readFile(configuration, "utf8"), '{"theme":"light"}');
    await rm(home, { force: true, recursive: true });
  }
);

test("a Claude account signs in to its own directory, and a key does not need one", () => {
  const launch = launchClaude({ loginProfile: "account_1" });

  assert.ok(launch.env(null).includes("CLAUDE_CONFIG_DIR=/home/agent/.claude-accounts/account_1"));
  assert.equal(JSON.stringify(launch.env("http://gateway")).includes("CONFIG_DIR"), false);
});

test("Codex uses its login, or the gateway for an API key", () => {
  assert.deepEqual(codexLaunchFor({ modelUrl: null, prompt: "--help me" }), {
    command: ["codex", "-c", 'sandbox_mode="danger-full-access"', "--no-alt-screen", "--", "--help me"],
    env: []
  });

  const { command, env } = codexLaunchFor({ modelUrl: "http://gateway" });
  assert.ok(command.includes('model_providers.sandpilot.base_url="http://gateway/v1"'));
  assert.equal(command.at(-1), "--no-alt-screen");
  assert.equal(env.length, 1);
});

test(
  "Codex continues its newest conversation, whatever account it started with",
  { skip: isWindows },
  async () => {
    const { home, run } = await createFakeHome("codex");
    const codexHome = path.join(home, "codex-home");
    const folder = path.join(codexHome, "sessions/2027/01/01");
    const resume = (prompt?: string) =>
      run(codexLaunchFor({ modelUrl: null, prompt, resume: true }).command, {
        CODEX_HOME: codexHome
      });
    const store = async (id: string, source: unknown, changedAt: number) => {
      const file = path.join(folder, `rollout-2027-01-01T10-00-0${changedAt}-${id}.jsonl`);
      await writeFile(file, `${JSON.stringify({ payload: { source } })}\n{}\n`);
      await utimes(file, changedAt, changedAt);
    };
    const settings = '-c sandbox_mode="danger-full-access"';

    assert.equal(resume(), `${settings} --no-alt-screen`);
    assert.equal(resume("-v $(id) *"), `${settings} --no-alt-screen -- -v $(id) *`);
    await mkdir(folder, { recursive: true });
    await store("01a2d27d-84db-73c1-b1f0-000000000001", "cli", 3);
    await store("01a2d27d-84db-73c1-b1f0-000000000002", "cli", 2);
    await store("01a2d27d-84db-73c1-b1f0-000000000003", { subagent: {} }, 4);
    assert.equal(
      resume(),
      `${settings} resume 01a2d27d-84db-73c1-b1f0-000000000001 --no-alt-screen`
    );
    assert.equal(
      resume("Go on"),
      `${settings} resume 01a2d27d-84db-73c1-b1f0-000000000001 --no-alt-screen -- Go on`
    );
    await rm(home, { force: true, recursive: true });
  }
);
