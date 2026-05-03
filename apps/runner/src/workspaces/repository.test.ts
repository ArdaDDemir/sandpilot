import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseGitBranchName,
  validateWorkspaceRepoUrl
} from "@sandpilot/shared";
import type { DockerWorkspaceClient } from "./docker-client.js";
import { createWorkspaceLifecycleService } from "./workspace-lifecycle.js";

test("repo URL validation allows HTTPS and git SSH repository URLs", () => {
  for (const repoUrl of [
    "https://github.com/sandpilot/example.git",
    "http://git.local/sandpilot/example",
    "git@github.com:sandpilot/example.git",
    "ssh://git@github.com/sandpilot/example.git"
  ]) {
    assert.deepEqual(validateWorkspaceRepoUrl(repoUrl), {
      ok: true,
      repoUrl
    });
  }
});

test("repo URL validation rejects local paths and injection-shaped values", () => {
  for (const repoUrl of [
    "/tmp/repo",
    "file:///tmp/repo",
    "C:\\repo",
    "https://github.com/sandpilot/example.git;rm -rf /",
    "https://github.com/sandpilot/example.git && echo bad",
    "--upload-pack=touch /tmp/bad",
    "git@github.com:sandpilot/example.git;echo bad"
  ]) {
    assert.equal(validateWorkspaceRepoUrl(repoUrl).ok, false, repoUrl);
  }
});

test("git branch parser trims normal output and ignores detached HEAD", () => {
  assert.equal(parseGitBranchName("main\n"), "main");
  assert.equal(parseGitBranchName("feature/workspace-clone\r\n"), "feature/workspace-clone");
  assert.equal(parseGitBranchName("HEAD\n"), null);
  assert.equal(parseGitBranchName("\n"), null);
});

test("workspace creation clones repo and returns detected branch", async () => {
  const calls: string[] = [];
  const dockerClient: DockerWorkspaceClient = {
    async cloneRepository(input) {
      calls.push(
        `clone:${input.repoUrl}:${input.containerId}:${input.gitAuthHeader ?? "none"}`
      );
    },
    async createWorkspaceContainer() {
      return {
        containerId: "container_1",
        volumeName: "sandpilot_vol_workspace_1"
      };
    },
    async deleteWorkspace() {
      throw new Error("not used");
    },
    async detectCurrentBranch() {
      calls.push("branch:container_1");
      return "main";
    },
    async inspectContainer() {
      return "RUNNING";
    },
    async isWorkspaceEmpty() {
      calls.push("empty:container_1");
      return true;
    },
    async startContainer() {},
    async stopContainer() {}
  };
  const service = createWorkspaceLifecycleService({
    dockerClient,
    image: "sandpilot-workspace:test"
  });

  const response = await service.createWorkspaceContainer(
    "workspace_1",
    "user_1",
    "https://github.com/sandpilot/example.git"
  );

  assert.equal("error" in response, false);

  if (!("error" in response)) {
    assert.equal(response.defaultBranch, "main");
  }

  assert.deepEqual(calls, [
    "empty:container_1",
    "clone:https://github.com/sandpilot/example.git:container_1:none",
    "branch:container_1"
  ]);
});

test("workspace creation passes Git auth headers to repository clone", async () => {
  const calls: unknown[] = [];
  const dockerClient: DockerWorkspaceClient = {
    async cloneRepository(input) {
      calls.push(input);
    },
    async createWorkspaceContainer() {
      return {
        containerId: "container_1",
        volumeName: "sandpilot_vol_workspace_1"
      };
    },
    async deleteWorkspace() {
      throw new Error("not used");
    },
    async detectCurrentBranch() {
      return "main";
    },
    async inspectContainer() {
      return "RUNNING";
    },
    async isWorkspaceEmpty() {
      return true;
    },
    async startContainer() {},
    async stopContainer() {}
  };
  const service = createWorkspaceLifecycleService({
    dockerClient,
    image: "sandpilot-workspace:test"
  });

  await service.createWorkspaceContainer(
    "workspace_1",
    "user_1",
    "https://github.com/sandpilot/private.git",
    "Authorization: Basic redacted"
  );

  assert.deepEqual(calls, [
    {
      containerId: "container_1",
      gitAuthHeader: "Authorization: Basic redacted",
      repoUrl: "https://github.com/sandpilot/private.git"
    }
  ]);
});

test("workspace creation rejects cloning into a non-empty workspace", async () => {
  const calls: unknown[] = [];
  const dockerClient: DockerWorkspaceClient = {
    async cloneRepository() {
      throw new Error("cloneRepository should not be called");
    },
    async createWorkspaceContainer() {
      return {
        containerId: "container_1",
        volumeName: "sandpilot_vol_workspace_1"
      };
    },
    async deleteWorkspace(input) {
      calls.push(input);
      return {
        containerRemoved: true,
        volumeRemoved: true
      };
    },
    async detectCurrentBranch() {
      return null;
    },
    async inspectContainer() {
      return "RUNNING";
    },
    async isWorkspaceEmpty() {
      return false;
    },
    async startContainer() {},
    async stopContainer() {}
  };
  const service = createWorkspaceLifecycleService({
    dockerClient,
    image: "sandpilot-workspace:test"
  });

  const response = await service.createWorkspaceContainer(
    "workspace_1",
    "user_1",
    "https://github.com/sandpilot/example.git"
  );

  assert.deepEqual(response, {
    error: {
      code: "WORKSPACE_NOT_EMPTY",
      message: "/workspace is not empty"
    }
  });
  assert.deepEqual(calls, [
    {
      containerName: "sandpilot_ws_workspace_1",
      removeVolume: true,
      volumeName: "sandpilot_vol_workspace_1"
    }
  ]);
});

test("workspace creation cleans up and returns the git clone error", async () => {
  const calls: unknown[] = [];
  const dockerClient: DockerWorkspaceClient = {
    async cloneRepository() {
      calls.push("clone");
      throw new Error("fatal: repository not found");
    },
    async createWorkspaceContainer() {
      return {
        containerId: "container_1",
        volumeName: "sandpilot_vol_workspace_1"
      };
    },
    async deleteWorkspace(input) {
      calls.push(input);
      return {
        containerRemoved: true,
        volumeRemoved: true
      };
    },
    async detectCurrentBranch() {
      throw new Error("not used");
    },
    async inspectContainer() {
      return "RUNNING";
    },
    async isWorkspaceEmpty() {
      calls.push("empty");
      return true;
    },
    async startContainer() {},
    async stopContainer() {}
  };
  const service = createWorkspaceLifecycleService({
    dockerClient,
    image: "sandpilot-workspace:test"
  });

  const response = await service.createWorkspaceContainer(
    "workspace_1",
    "user_1",
    "https://github.com/sandpilot/missing.git"
  );

  assert.deepEqual(response, {
    error: {
      code: "GIT_CLONE_FAILED",
      message: "Repository clone failed: fatal: repository not found"
    }
  });
  assert.deepEqual(calls, [
    "empty",
    "clone",
    {
      containerName: "sandpilot_ws_workspace_1",
      removeVolume: true,
      volumeName: "sandpilot_vol_workspace_1"
    }
  ]);
});
