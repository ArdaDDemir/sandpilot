import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceLifecycleService } from "./workspace-lifecycle.js";
import { createWorkspaceHostLimits, type DockerWorkspaceClient } from "./docker-client.js";

const createClient = () => {
  const calls: unknown[] = [];
  const client: DockerWorkspaceClient = {
    async cloneRepository() {
      throw new Error("not used");
    },
    async createWorkspaceContainer() {
      throw new Error("not used");
    },
    async deleteWorkspace(input) {
      calls.push(input);
      return {
        containerRemoved: true,
        volumeRemoved: input.removeVolume
      };
    },
    async detectCurrentBranch() {
      throw new Error("not used");
    },
    async inspectContainer() {
      throw new Error("not used");
    },
    async isWorkspaceEmpty() {
      throw new Error("not used");
    },
    async startContainer() {
      throw new Error("not used");
    },
    async stopContainer() {
      throw new Error("not used");
    }
  };

  return {
    calls,
    client
  };
};

test("workspace lifecycle delete uses generated Sandpilot names", async () => {
  const { calls, client } = createClient();
  const service = createWorkspaceLifecycleService({
    dockerClient: client,
    image: "sandpilot-workspace:test"
  });

  assert.deepEqual(
    await service.deleteWorkspace("workspace_1", "sandpilot_vol_workspace_1", true),
    {
      containerRemoved: true,
      volumeRemoved: true
    }
  );
  assert.deepEqual(calls, [
    {
      containerName: "sandpilot_ws_workspace_1",
      removeVolume: true,
      volumeName: "sandpilot_vol_workspace_1"
    }
  ]);
});

test("workspace lifecycle delete rejects unsafe workspace ids before Docker calls", async () => {
  const { calls, client } = createClient();
  const service = createWorkspaceLifecycleService({
    dockerClient: client,
    image: "sandpilot-workspace:test"
  });

  assert.deepEqual(await service.deleteWorkspace("../secret", null, true), {
    error: {
      code: "INVALID_WORKSPACE_ID",
      message: "Workspace ID contains unsupported characters"
    }
  });
  assert.deepEqual(calls, []);
});

test("workspace lifecycle delete returns typed partial cleanup errors", async () => {
  const service = createWorkspaceLifecycleService({
    dockerClient: {
      ...createClient().client,
      async deleteWorkspace() {
        throw new Error("Volume removal failed");
      }
    },
    image: "sandpilot-workspace:test"
  });

  assert.deepEqual(
    await service.deleteWorkspace("workspace_1", "sandpilot_vol_workspace_1", true),
    {
      error: {
        code: "WORKSPACE_DELETE_FAILED",
        message: "Volume removal failed"
      }
    }
  );
});

test("workspace lifecycle stop treats Docker already-stopped responses as stopped", async () => {
  const service = createWorkspaceLifecycleService({
    dockerClient: {
      ...createClient().client,
      async stopContainer() {
        const error = new Error("container already stopped") as Error & {
          statusCode: number;
        };
        error.statusCode = 304;
        throw error;
      }
    },
    image: "sandpilot-workspace:test"
  });

  assert.deepEqual(await service.stopWorkspaceContainer("container_1"), {
    status: "STOPPED"
  });
});

test("workspace containers are hardened and accept optional resource limits", () => {
  const defaults = createWorkspaceHostLimits({});

  assert.deepEqual(defaults.SecurityOpt, ["no-new-privileges"]);
  assert.equal(defaults.Init, true);
  assert.equal(defaults.Memory, undefined);

  const limited = createWorkspaceHostLimits({
    SANDPILOT_WORKSPACE_CPUS: "1.5",
    SANDPILOT_WORKSPACE_MEMORY_MB: "2048"
  });

  assert.equal(limited.Memory, 2_147_483_648);
  assert.equal(limited.NanoCpus, 1_500_000_000);
  assert.equal(
    createWorkspaceHostLimits({ SANDPILOT_WORKSPACE_MEMORY_MB: "lots" }).Memory,
    undefined
  );
});
