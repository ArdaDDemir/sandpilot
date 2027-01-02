import assert from "node:assert/strict";
import { test } from "node:test";
import { parseListeningPorts } from "./listening-ports.js";

const socket = (address: string, user = "") =>
  `LISTEN 0      511    ${address} 0.0.0.0:* ${user ? `users:((${user},fd=18))` : ""}`;

const processLine = (pid: number, folder: string, ...command: string[]) =>
  ["process", pid, folder, ...command, ""].join("\t");

test("servers are listed once, with their program and the folder of the agent", () => {
  const output = [
    socket("0.0.0.0:8000", '"python3",pid=33'),
    socket("127.0.0.1:5173", '"node-MainThread",pid=39'),
    socket("[::1]:5173", '"node-MainThread",pid=39'),
    socket("*:3000", '"next-server ",pid=51'),
    socket("*:4321", '"node",pid=52'),
    socket("0.0.0.0:9000"),
    processLine(33, "/workspace", "/usr/bin/python3.13", "-m", "http.server", "8000"),
    processLine(
      39,
      "/workspace/.sandpilot/worktrees/fix-timer/web",
      "node",
      "--no-warnings",
      "/workspace/node_modules/vite/bin/vite.js",
      "--token=secret"
    ),
    processLine(51, "/workspace", "next-server (v16.5.3)"),
    processLine(52, "/workspace", "node", "-e", "const secret = 1")
  ].join("\n");

  assert.deepEqual(parseListeningPorts(output), [
    { port: 3000, program: "next-server", worktree: null },
    { port: 4321, program: "node", worktree: null },
    { port: 5173, program: "vite", worktree: "fix-timer" },
    { port: 8000, program: "http.server", worktree: null },
    { port: 9000, program: null, worktree: null }
  ]);
});

test("ports of Sandpilot and of the agent programs are left out", () => {
  assert.deepEqual(
    parseListeningPorts(
      [
        socket("127.0.0.1:47800", '"node-MainThread",pid=63'),
        socket("127.0.0.1:4096", '"opencode",pid=75'),
        socket("127.0.0.1:1455", '"node-MainThread",pid=80'),
        processLine(75, "/workspace", "opencode", "serve"),
        processLine(80, "/workspace", "node", "/usr/local/bin/codex", "login")
      ].join("\n")
    ),
    []
  );
});

test("an image without ss has no list, which is not the same as no servers", () => {
  assert.equal(parseListeningPorts("unavailable\n"), null);
  assert.deepEqual(parseListeningPorts("\n"), []);
});
