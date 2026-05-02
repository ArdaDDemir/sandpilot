import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWorkspaceDockerNames,
  isSandpilotWorkspaceContainerName,
  isSandpilotWorkspaceVolumeName,
  validateWorkspaceId
} from "./docker-names.js";

test("workspace Docker names are generated from safe workspace IDs", () => {
  const names = createWorkspaceDockerNames("clx123abc_DEF-456");

  assert.deepEqual(names, {
    containerName: "sandpilot_ws_clx123abc_DEF-456",
    volumeName: "sandpilot_vol_clx123abc_DEF-456"
  });
});

test("workspace ID validation rejects traversal and Docker-name unsafe values", () => {
  for (const value of ["../secret", "..", "ws/name", "ws.name", "", "ws name"]) {
    assert.equal(validateWorkspaceId(value).ok, false);
  }
});

test("workspace Docker delete guards only allow Sandpilot-owned names", () => {
  assert.equal(isSandpilotWorkspaceContainerName("sandpilot_ws_workspace_1"), true);
  assert.equal(isSandpilotWorkspaceContainerName("redis"), false);
  assert.equal(isSandpilotWorkspaceContainerName("../sandpilot_ws_bad"), false);
  assert.equal(isSandpilotWorkspaceVolumeName("sandpilot_vol_workspace_1"), true);
  assert.equal(isSandpilotWorkspaceVolumeName("postgres-data"), false);
  assert.equal(isSandpilotWorkspaceVolumeName("sandpilot_ws_workspace_1"), false);
});
