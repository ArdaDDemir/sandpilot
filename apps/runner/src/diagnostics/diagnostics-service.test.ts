import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createRunnerDiagnosticsService } from "./diagnostics-service.js";

test("runner diagnostics reports missing workspace image and Codex CLI", async () => {
  const secretsRoot = await mkdtemp(path.join(os.tmpdir(), "sandpilot-diag-"));
  const service = createRunnerDiagnosticsService({
    codexCliAvailable: async () => false,
    dockerClient: {
      async imageExists() {
        return false;
      },
      async ping() {}
    },
    secretsRoot,
    workspaceImage: "sandpilot-workspace:test"
  });

  const diagnostics = await service.getDiagnostics();

  assert.equal(diagnostics.service, "runner");
  assert.equal(
    diagnostics.checks.find((check) => check.id === "docker")?.status,
    "OK"
  );
  assert.equal(
    diagnostics.checks.find((check) => check.id === "workspace-image")?.status,
    "WARNING"
  );
  assert.equal(
    diagnostics.checks.find((check) => check.id === "codex-cli")?.status,
    "WARNING"
  );

  await rm(secretsRoot, { force: true, recursive: true });
});

test("runner diagnostics reports Docker daemon errors", async () => {
  const secretsRoot = await mkdtemp(path.join(os.tmpdir(), "sandpilot-diag-"));
  const service = createRunnerDiagnosticsService({
    codexCliAvailable: async () => true,
    dockerClient: {
      async imageExists() {
        return true;
      },
      async ping() {
        throw new Error("Docker is unavailable");
      }
    },
    secretsRoot,
    workspaceImage: "sandpilot-workspace:test"
  });

  const diagnostics = await service.getDiagnostics();

  assert.equal(
    diagnostics.checks.find((check) => check.id === "docker")?.status,
    "ERROR"
  );
  assert.equal(
    diagnostics.checks.find((check) => check.id === "workspace-image")?.status,
    "OK"
  );
  assert.equal(
    diagnostics.checks.find((check) => check.id === "codex-cli")?.status,
    "OK"
  );

  await rm(secretsRoot, { force: true, recursive: true });
});

test("runner diagnostics warns when Docker usage is high", async () => {
  const secretsRoot = await mkdtemp(path.join(os.tmpdir(), "sandpilot-diag-"));
  const service = createRunnerDiagnosticsService({
    codexCliAvailable: async () => true,
    dockerClient: {
      async getSystemUsage() {
        return {
          imagesBytes: 42 * 1024 * 1024 * 1024,
          volumesBytes: 18 * 1024 * 1024 * 1024
        };
      },
      async getWorkspaceResourceCounts() {
        return {
          containers: 1,
          volumes: 2
        };
      },
      async imageExists() {
        return true;
      },
      async ping() {}
    },
    secretsRoot,
    workspaceImage: "sandpilot-workspace:test"
  });

  const diagnostics = await service.getDiagnostics();

  assert.equal(
    diagnostics.checks.find((check) => check.id === "docker-usage")?.status,
    "WARNING"
  );
  assert.match(
    diagnostics.checks.find((check) => check.id === "docker-usage")?.message ?? "",
    /60\.0 GB/
  );
  assert.equal(
    diagnostics.checks.find((check) => check.id === "workspace-resources")?.status,
    "OK"
  );

  await rm(secretsRoot, { force: true, recursive: true });
});

test("runner diagnostics warns when workspace resource count is high", async () => {
  const secretsRoot = await mkdtemp(path.join(os.tmpdir(), "sandpilot-diag-"));
  const service = createRunnerDiagnosticsService({
    codexCliAvailable: async () => true,
    dockerClient: {
      async getSystemUsage() {
        return {
          imagesBytes: 1024,
          volumesBytes: 2048
        };
      },
      async getWorkspaceResourceCounts() {
        return {
          containers: 13,
          volumes: 21
        };
      },
      async imageExists() {
        return true;
      },
      async ping() {}
    },
    secretsRoot,
    workspaceImage: "sandpilot-workspace:test"
  });

  const diagnostics = await service.getDiagnostics();

  assert.equal(
    diagnostics.checks.find((check) => check.id === "docker-usage")?.status,
    "OK"
  );
  assert.equal(
    diagnostics.checks.find((check) => check.id === "workspace-resources")?.status,
    "WARNING"
  );
  assert.match(
    diagnostics.checks.find((check) => check.id === "workspace-resources")?.message ?? "",
    /13 workspace containers and 21 workspace volumes/
  );

  await rm(secretsRoot, { force: true, recursive: true });
});

test("runner diagnostics warns when Docker resource inspection fails", async () => {
  const secretsRoot = await mkdtemp(path.join(os.tmpdir(), "sandpilot-diag-"));
  const service = createRunnerDiagnosticsService({
    codexCliAvailable: async () => true,
    dockerClient: {
      async getSystemUsage() {
        throw new Error("df unavailable");
      },
      async getWorkspaceResourceCounts() {
        throw new Error("list unavailable");
      },
      async imageExists() {
        return true;
      },
      async ping() {}
    },
    secretsRoot,
    workspaceImage: "sandpilot-workspace:test"
  });

  const diagnostics = await service.getDiagnostics();

  assert.equal(
    diagnostics.checks.find((check) => check.id === "docker-usage")?.status,
    "WARNING"
  );
  assert.equal(
    diagnostics.checks.find((check) => check.id === "workspace-resources")?.status,
    "WARNING"
  );

  await rm(secretsRoot, { force: true, recursive: true });
});
