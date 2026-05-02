import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWorkspaceGitService,
  parseGitStatusPorcelain,
  type DockerWorkspaceGitClient
} from "./git-service.js";

test("git status parser returns staged and unstaged file state", () => {
  assert.deepEqual(
    parseGitStatusPorcelain(" M README.md\nA  src/new.ts\n?? scratch.txt\nMM src/both.ts\n"),
    [
      {
        path: "README.md",
        status: "modified",
        staged: false,
        unstaged: true
      },
      {
        path: "src/new.ts",
        status: "added",
        staged: true,
        unstaged: false
      },
      {
        path: "scratch.txt",
        status: "untracked",
        staged: false,
        unstaged: true
      },
      {
        path: "src/both.ts",
        status: "modified",
        staged: true,
        unstaged: true
      }
    ]
  );
});

test("workspace git service reads status and diff through docker client", async () => {
  const calls: unknown[] = [];
  const client: DockerWorkspaceGitClient = {
    async diff(input) {
      calls.push(input);
      return "diff --git a/README.md b/README.md\n";
    },
    async status() {
      return " M README.md\n";
    }
  };
  const service = createWorkspaceGitService({ dockerClient: client });

  assert.deepEqual(await service.status("container_1"), {
    files: [
      {
        path: "README.md",
        status: "modified",
        staged: false,
        unstaged: true
      }
    ]
  });
  assert.deepEqual(await service.diff("container_1", "README.md"), {
    diff: "diff --git a/README.md b/README.md\n",
    path: "README.md"
  });
  assert.deepEqual(calls, [
    {
      containerId: "container_1",
      path: "README.md"
    }
  ]);
});

test("workspace git service rejects dangerous diff paths before docker calls", async () => {
  let called = false;
  const client: DockerWorkspaceGitClient = {
    async diff() {
      called = true;
      return "";
    },
    async status() {
      return "";
    }
  };
  const service = createWorkspaceGitService({ dockerClient: client });

  assert.deepEqual(await service.diff("container_1", "../secret"), {
    error: {
      code: "INVALID_FILE_PATH",
      message: "File path must stay inside /workspace"
    }
  });
  assert.equal(called, false);
});
