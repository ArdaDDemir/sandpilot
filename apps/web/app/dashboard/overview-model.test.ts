import assert from "node:assert/strict";
import test from "node:test";
import type {
  ProviderCard,
  ProviderStatus,
  SystemDiagnosticsResponse
} from "@sandpilot/shared";
import {
  buildSetupSteps,
  summarizeAccounts,
  summarizeHealth,
  summarizeWorkspaces
} from "./overview-model";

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

const agent = (provider: ProviderCard["provider"], statuses: ProviderStatus[]): ProviderCard => ({
  accounts: statuses.map((status, index) => ({
    detail: null,
    id: String(index),
    kind: "API_KEY",
    label: `Key ${index + 1}`,
    status
  })),
  description: "",
  name: provider,
  provider
});

test("a coding agent counts as connected, GitHub alone does not", () => {
  const services = summarizeHealth(diagnostics());
  const agentStep = (providers: ProviderCard[]) =>
    buildSetupSteps({ providers, services, workspaceCount: 0 })[1]?.done;

  assert.equal(agentStep([agent("GITHUB", ["CONNECTED"])]), false);
  assert.equal(agentStep([agent("CLAUDE", ["ERROR"])]), false);
  assert.equal(agentStep([agent("CLAUDE", ["ERROR", "CONNECTED"])]), true);
});

test("the dashboard sums up accounts and workspaces", () => {
  assert.deepEqual(
    [[], ["ERROR"], ["CONNECTED"], ["CONNECTED", "ERROR", "CONNECTED"]].map((statuses) =>
      summarizeAccounts(agent("CODEX", statuses as ProviderStatus[]))
    ),
    ["No account yet", "Needs a new sign-in", "Key 1", "2 accounts"]
  );
  assert.deepEqual(
    [[], ["STOPPED"], ["RUNNING"], ["RUNNING", "STOPPED"]].map(summarizeWorkspaces),
    [
      "You have no workspaces yet.",
      "No workspace is running.",
      "1 of 1 workspace is running.",
      "1 of 2 workspaces are running."
    ]
  );
});
