import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { createShellCleanupCommand, createShellCommand } from "./shell-commands.js";

const supported =
  process.platform === "linux" && spawnSync("ps", ["--version"]).status === 0;

test("closing terminals ends idle shells and keeps busy ones", { skip: !supported }, async () => {
  const open = (id: string, input: string) => {
    const [file = "", ...args] = createShellCommand(["/bin/bash"]);
    const child = spawn(file, args, {
      env: { ...process.env, SANDPILOT_TERMINAL_ID: id },
      stdio: ["pipe", "ignore", "ignore"]
    });
    child.stdin.write(input);
    return child;
  };
  const close = (id: string) => {
    const [file = "", ...args] = createShellCleanupCommand();
    spawnSync(file, args, { env: { ...process.env, SANDPILOT_TERMINAL_ID: id } });
  };
  const ended = (child: ReturnType<typeof open>) =>
    child.exitCode !== null || child.signalCode !== null;
  const prefix = `test-${process.pid}`;
  const idle = open(`${prefix}-idle`, "");
  const busy = open(`${prefix}-busy`, "sleep 2\n");
  const attached = open(`${prefix}-attached`, "");

  try {
    await sleep(500);
    close(`${prefix}-idle`);
    close(`${prefix}-busy`);
    await sleep(300);
    assert.deepEqual([ended(idle), ended(busy), ended(attached)], [true, false, false]);

    await sleep(2000);
    close(`${prefix}-another`);
    await sleep(300);
    assert.deepEqual([ended(busy), ended(attached)], [true, false]);
  } finally {
    for (const child of [idle, busy, attached]) {
      child.kill("SIGKILL");
    }
    close(`${prefix}-attached`);
  }
});
