import assert from "node:assert/strict";
import test from "node:test";
import type { WorkspaceCard } from "@sandpilot/shared";
import { buildCoreLoopSteps } from "./[id]/core-loop-model";

const workspace = (overrides: Partial<WorkspaceCard>): WorkspaceCard => ({
  containerId: "container_1",
  createdAt: "2026-05-03T00:00:00.000Z",
  defaultBranch: "main",
  id: "workspace_1",
  name: "Dogfood",
  repoUrl: null,
  status: "RUNNING",
  updatedAt: "2026-05-03T00:00:00.000Z",
  volumeName: "sandpilot-workspace-workspace_1",
  ...overrides
});

test("core loop marks tools ready when a workspace container exists", () => {
  const steps = buildCoreLoopSteps(workspace({}));

  assert.deepEqual(
    steps.map((step) => [step.label, step.state, step.action ?? null]),
    [
      ["Workspace", "ready", null],
      ["Terminal", "ready", "Terminal"],
      ["Files", "ready", "Files"],
      ["Git", "ready", "Git"],
      ["Preview", "ready", "Preview"],
      ["Cleanup", "action", null]
    ]
  );
});

test("core loop blocks workspace tools until a container exists", () => {
  const steps = buildCoreLoopSteps(
    workspace({
      containerId: null,
      status: "CREATING"
    })
  );

  assert.equal(steps[0]?.state, "blocked");
  assert.equal(steps[0]?.detail, "Container is still pending");
  assert.deepEqual(
    steps.slice(1, 5).map((step) => step.state),
    ["blocked", "blocked", "blocked", "blocked"]
  );
});
