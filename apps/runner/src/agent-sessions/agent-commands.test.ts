import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { agentLaunchFor } from "./agent-commands.js";

const sessionId = "550e8400-e29b-41d4-a716-446655440000";

test("OpenCode uses only the connected provider and ignores repository settings", () => {
  const launch = agentLaunchFor("OPENCODE", "ses_1", {
    apiKey: "key",
    modelProvider: "openrouter"
  });
  const config = launch?.env.find((item) => item.startsWith("OPENCODE_CONFIG_CONTENT="));

  assert.ok(launch?.env.includes("OPENROUTER_API_KEY=key"));
  assert.ok(launch?.env.includes("OPENCODE_CONFIG_PROJECT_DISABLE=1"));
  assert.deepEqual(JSON.parse(config?.slice(config.indexOf("=") + 1) ?? "").enabled_providers, [
    "openrouter"
  ]);
});

test("OpenCode does not start without a key, Claude Code can sign in itself", () => {
  assert.equal(agentLaunchFor("OPENCODE", "ses_1", null), null);
  assert.deepEqual(agentLaunchFor("CLAUDE", sessionId, null)?.env, ["DISABLE_AUTOUPDATER=1"]);
});

test("unsafe session ids and unknown model providers are refused", () => {
  assert.equal(agentLaunchFor("CLAUDE", "--dangerously-skip-permissions", null), null);
  assert.equal(agentLaunchFor("CLAUDE", "../x", null), null);
  assert.equal(
    agentLaunchFor("OPENCODE", "ses_1", { apiKey: "key", modelProvider: "other" as never }),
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
    const run = () =>
      execFileSync(command, args, {
        encoding: "utf8",
        env: { HOME: home, PATH: `${home}:${process.env.PATH}` }
      }).trim();

    assert.equal(run(), `--session-id ${sessionId}`);
    await mkdir(project, { recursive: true });
    await writeFile(path.join(project, `${sessionId}.jsonl`), "{}");
    assert.equal(run(), `--resume ${sessionId}`);

    await rm(home, { force: true, recursive: true });
  }
);
