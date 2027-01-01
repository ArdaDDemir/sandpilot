import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPortCheckResult,
  createServiceReachabilityResult,
  formatPortOwner,
  formatPortRemediation,
  validateDevConfig
} from "./dev-preflight.js";

test("dev preflight reports occupied ports with Windows kill commands", () => {
  const owner = formatPortOwner({
    pid: 1234,
    processName: "node.exe"
  });
  const remediation = formatPortRemediation(4001, "win32", 1234);

  assert.equal(owner, "PID 1234 (node.exe)");
  assert.match(remediation, /Get-NetTCPConnection -LocalPort 4001/);
  assert.match(remediation, /Stop-Process -Id 1234 -Force/);
});

test("dev preflight validates URL and port env consistency", () => {
  const results = validateDevConfig({
    API_PORT: "4000",
    AUTH_SECRET: "test-secret",
    DATABASE_URL: "postgresql://sandpilot:sandpilot@127.0.0.1:15432/sandpilot",
    NEXT_PUBLIC_API_URL: "http://localhost:4001",
    RUNNER_PORT: "4001",
    RUNNER_URL: "http://localhost:4000"
  });

  assert.equal(
    results.some(
      (result) =>
        result.level === "error" &&
        result.name === "RUNNER_URL" &&
        result.details.includes("RUNNER_PORT")
    ),
    true
  );
  assert.equal(
    results.some(
      (result) =>
        result.level === "error" &&
        result.name === "NEXT_PUBLIC_API_URL" &&
        result.details.includes("API_PORT")
    ),
    true
  );
});

test("dev preflight accepts a public API URL behind a reverse proxy", () => {
  const results = validateDevConfig({
    API_PORT: "4000",
    AUTH_SECRET: "test-secret",
    DATABASE_URL: "postgresql://sandpilot:sandpilot@127.0.0.1:15432/sandpilot",
    NEXT_PUBLIC_API_URL: "https://api.example.com",
    RUNNER_PORT: "4001",
    RUNNER_URL: "http://localhost:4001"
  });

  assert.deepEqual(results, []);
});

test("dev preflight warns when the runner binds publicly", () => {
  const results = validateDevConfig({
    API_PORT: "4000",
    AUTH_SECRET: "test-secret",
    DATABASE_URL: "postgresql://sandpilot:sandpilot@127.0.0.1:15432/sandpilot",
    NEXT_PUBLIC_API_URL: "http://localhost:4000",
    RUNNER_HOST: "0.0.0.0",
    RUNNER_PORT: "4001",
    RUNNER_URL: "http://localhost:4001"
  });

  assert.equal(
    results.some(
      (result) =>
        result.level === "warning" &&
        result.name === "RUNNER_HOST" &&
        result.details.includes("public interfaces")
    ),
    true
  );
});

test("dev preflight creates a blocking check for occupied ports", () => {
  const result = createPortCheckResult("Runner", 4001, false, {
    pid: 1234,
    processName: "node.exe"
  });

  assert.equal(result.level, "error");
  assert.equal(result.name, "Runner port");
  assert.match(result.details, /Port 4001 is occupied by PID 1234/);
  assert.equal(result.fix, formatPortRemediation(4001, process.platform, 1234));
});

test("dev preflight creates a blocking database check when Postgres is unreachable", () => {
  const result = createServiceReachabilityResult(
    {
      missingLevel: "error",
      name: "Database",
      unavailableLevel: "error",
      url: "postgresql://sandpilot:sandpilot@127.0.0.1:15432/sandpilot"
    },
    false
  );

  assert.equal(result.level, "error");
  assert.equal(result.name, "Database");
  assert.match(result.details, /not reachable/);
  assert.match(result.fix ?? "", /docker compose/);
});

test("dev preflight blocks the example AUTH_SECRET", () => {
  const results = validateDevConfig({
    AUTH_SECRET: "change-this-to-a-long-random-secret",
    DATABASE_URL: "postgresql://sandpilot:sandpilot@127.0.0.1:15432/sandpilot"
  });

  assert.deepEqual(
    results.map((result) => [result.name, result.level]),
    [["AUTH_SECRET", "error"]]
  );
});
