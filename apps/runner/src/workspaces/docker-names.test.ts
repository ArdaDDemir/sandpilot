import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWorkspaceDockerNames,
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

