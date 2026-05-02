import assert from "node:assert/strict";
import { test } from "node:test";
import type { WorkspaceFileEntry } from "@sandpilot/shared";
import {
  createWorkspaceFileService,
  type DockerWorkspaceFileClient
} from "./file-service.js";

const entries: WorkspaceFileEntry[] = [
  {
    name: "src",
    path: "src",
    size: null,
    type: "directory"
  },
  {
    name: "README.md",
    path: "README.md",
    size: 12,
    type: "file"
  }
];

test("workspace file service lists files with normalized paths", async () => {
  const calls: unknown[] = [];
  const client: DockerWorkspaceFileClient = {
    async listDirectory(input) {
      calls.push(input);
      return entries;
    },
    async readTextFile() {
      throw new Error("not used");
    },
    async writeTextFile() {
      throw new Error("not used");
    }
  };
  const service = createWorkspaceFileService({ dockerClient: client });

  assert.deepEqual(await service.listFiles("container_1", "src"), {
    entries,
    path: "src"
  });
  assert.deepEqual(calls, [
    {
      containerId: "container_1",
      path: "/workspace/src"
    }
  ]);
});

test("workspace file service rejects traversal before Docker calls", async () => {
  let called = false;
  const client: DockerWorkspaceFileClient = {
    async listDirectory() {
      called = true;
      return [];
    },
    async readTextFile() {
      called = true;
      return {
        content: "",
        size: 0
      };
    },
    async writeTextFile() {
      called = true;
      return {
        size: 0
      };
    }
  };
  const service = createWorkspaceFileService({ dockerClient: client });

  assert.deepEqual(await service.readFile("container_1", "../auth.json"), {
    error: {
      code: "INVALID_FILE_PATH",
      message: "File path must stay inside /workspace"
    }
  });
  assert.equal(called, false);
});

test("workspace file service returns typed binary and large file errors", async () => {
  const client: DockerWorkspaceFileClient = {
    async listDirectory() {
      return [];
    },
    async readTextFile() {
      return {
        error: {
          code: "BINARY_FILE_NOT_SUPPORTED",
          message: "Binary files cannot be opened in the editor"
        }
      };
    },
    async writeTextFile() {
      return {
        size: 0
      };
    }
  };
  const service = createWorkspaceFileService({ dockerClient: client });

  assert.deepEqual(await service.readFile("container_1", "image.png"), {
    error: {
      code: "BINARY_FILE_NOT_SUPPORTED",
      message: "Binary files cannot be opened in the editor"
    }
  });

  assert.deepEqual(
    await service.writeFile("container_1", "huge.txt", "x".repeat(1_048_577)),
    {
      error: {
        code: "FILE_TOO_LARGE",
        message: "File is too large for the editor"
      }
    }
  );
});
