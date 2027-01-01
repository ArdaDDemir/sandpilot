import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { agentLaunchFor, codexLaunchFor } from "./agent-commands.js";

const sessionId = "550e8400-e29b-41d4-a716-446655440000";

test("OpenCode uses only the connected provider and ignores repository settings", () => {
  const env = agentLaunchFor("OPENCODE", "ses_1", "openrouter")?.env("http://gateway") ?? [];
  const setting = env.find((item) => item.startsWith("OPENCODE_CONFIG_CONTENT="));
  const config = JSON.parse(setting?.slice(setting.indexOf("=") + 1) ?? "");

  assert.ok(env.includes("OPENCODE_CONFIG_PROJECT_DISABLE=1"));
  assert.deepEqual(config.enabled_providers, ["openrouter"]);
  assert.equal(config.provider.openrouter.options.baseURL, "http://gateway/api/v1");
});

test("OpenCode does not start without a key, Claude Code can sign in itself", () => {
  assert.equal(agentLaunchFor("OPENCODE", "ses_1", null), null);
  assert.deepEqual(agentLaunchFor("CLAUDE", sessionId, null)?.env(null), ["DISABLE_AUTOUPDATER=1"]);
});

test("unsafe session ids and unknown model providers are refused", () => {
  assert.equal(agentLaunchFor("CLAUDE", "--dangerously-skip-permissions", null), null);
  assert.equal(agentLaunchFor("CLAUDE", "../x", null), null);
  assert.equal(agentLaunchFor("CLAUDE", sessionId, null, "../x"), null);
  assert.equal(
    agentLaunchFor("OPENCODE", "ses_1", "other" as never),
    null
  );
});

test(
  "Claude Code resumes a stored conversation and otherwise starts one",
  { skip: process.platform === "win32" },
  async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "sandpilot-claude-"));
    const project = path.join(home, ".claude", "projects", "-workspace");
    const binary = path.join(home, "claude");
    await writeFile(binary, '#!/bin/sh\necho "$@"\n');
    await chmod(binary, 0o755);
    const [command = "", ...args] = agentLaunchFor("CLAUDE", sessionId, null)?.command ?? [];
    const run = (env: NodeJS.ProcessEnv = {}) =>
      execFileSync(command, args, {
        encoding: "utf8",
        env: { ...env, HOME: home, PATH: `${home}:${process.env.PATH}` }
      }).trim();
    const secondAccount = path.join(home, ".claude-accounts", "second");

    assert.equal(run(), `--session-id ${sessionId}`);
    await mkdir(project, { recursive: true });
    await writeFile(path.join(project, `${sessionId}.jsonl`), "{}");
    assert.equal(run(), `--resume ${sessionId}`);

    // Another account sees the same conversations.
    for (let start = 0; start < 2; start += 1) {
      assert.equal(run({ CLAUDE_CONFIG_DIR: secondAccount }), `--resume ${sessionId}`);
    }
    assert.ok(
      await stat(path.join(secondAccount, "projects", "-workspace", `${sessionId}.jsonl`))
    );

    await rm(home, { force: true, recursive: true });
  }
);

test("a Claude account signs in to its own directory, and a key does not need one", () => {
  const launch = agentLaunchFor("CLAUDE", sessionId, null, "account_1");

  assert.ok(launch?.env(null).includes("CLAUDE_CONFIG_DIR=/home/agent/.claude-accounts/account_1"));
  assert.equal(JSON.stringify(launch?.env("http://gateway")).includes("CONFIG_DIR"), false);
});

test("Codex uses its login, or the gateway for an API key", () => {
  assert.deepEqual(codexLaunchFor("conversation", null), {
    command: ["codex", "resume", "conversation", "--no-alt-screen"],
    env: []
  });

  const { command } = codexLaunchFor("conversation", "http://gateway");
  assert.ok(command.includes('model_providers.sandpilot.base_url="http://gateway/v1"'));
  assert.deepEqual(command.slice(-3), ["resume", "conversation", "--no-alt-screen"]);
});
