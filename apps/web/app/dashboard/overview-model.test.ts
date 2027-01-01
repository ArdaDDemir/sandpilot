import assert from "node:assert/strict";
import test from "node:test";
import type { SystemDiagnosticsResponse } from "@sandpilot/shared";
import { buildSetupSteps, summarizeHealth } from "./overview-model";

const check = (id: string, status: "ERROR" | "OK" | "WARNING") => ({
  id,
  label: id,
  message: "",
  status
});

const diagnostics = (
  overrides: Partial<SystemDiagnosticsResponse> = {}
): SystemDiagnosticsResponse => ({
  checkedAt: "2026-05-03T00:00:00.000Z",
  checks: [check("api", "OK"), check("database", "OK"), check("runner", "OK")],
  runner: {
    checkedAt: "2026-05-03T00:00:00.000Z",
    checks: [check("docker", "OK"), check("workspace-image", "ERROR")],
    service: "runner"
  },
  service: "api",
  ...overrides
});

test("dashboard health reflects the measured diagnostics", () => {
  assert.deepEqual(
    summarizeHealth(diagnostics()).map((item) => [item.label, item.status]),
    [
      ["API", "OK"],
      ["Database", "OK"],
      ["Runner", "OK"],
      ["Docker", "OK"],
      ["Workspace image", "ERROR"]
    ]
  );
});

test("dashboard never reports unmeasured services as working", () => {
  const services = summarizeHealth(
    diagnostics({ checks: [check("api", "OK"), check("runner", "ERROR")], runner: null })
  );

  assert.equal(services.find((item) => item.label === "Docker")?.summary, "Not checked");
  assert.equal(
    summarizeHealth(null).some((item) => item.status === "OK"),
    false
  );
});

test("setup steps complete from real state", () => {
  const services = summarizeHealth(diagnostics());

  assert.deepEqual(
    buildSetupSteps({ providers: [], services, workspaceCount: 1 }).map((step) => step.done),
    [false, false, true]
  );
});
