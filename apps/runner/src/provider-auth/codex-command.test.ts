import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CodexCommandNotFoundError,
  resolveCodexCommand
} from "./codex-command.js";

test("Codex command resolution tries codex.cmd first on Windows", async () => {
  const attempts: string[] = [];

  const resolved = await resolveCodexCommand({
    platform: "win32",
    probe: async (command) => {
      attempts.push(command);
      return command === "codex.cmd";
    }
  });

  assert.deepEqual(resolved, {
    argsPrefix: [],
    command: "codex.cmd",
    shell: true
  });
  assert.deepEqual(attempts, ["codex.cmd"]);
});

test("Codex command resolution tries Windows fallbacks in order", async () => {
  const attempts: string[] = [];

  const resolved = await resolveCodexCommand({
    platform: "win32",
    probe: async (command) => {
      attempts.push(command);
      return command === "codex.exe";
    }
  });

  assert.deepEqual(resolved, {
    argsPrefix: [],
    command: "codex.exe",
    shell: true
  });
  assert.deepEqual(attempts, ["codex.cmd", "codex.exe"]);
});

test("Codex command resolution uses codex on non-Windows", async () => {
  const attempts: string[] = [];

  const resolved = await resolveCodexCommand({
    platform: "linux",
    probe: async (command) => {
      attempts.push(command);
      return true;
    }
  });

  assert.deepEqual(resolved, {
    argsPrefix: [],
    command: "codex",
    shell: false
  });
  assert.deepEqual(attempts, ["codex"]);
});

test("Codex command resolution throws when no candidate is available", async () => {
  await assert.rejects(
    resolveCodexCommand({
      platform: "win32",
      probe: async () => false
    }),
    CodexCommandNotFoundError
  );
});
