import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWorkspaceExecService,
  type DockerWorkspaceExecClient
} from "./exec-service.js";

test("workspace exec service runs allowed argv arrays", async () => {
  let command:
    | {
        argv: string[];
        containerId: string;
      }
    | null = null;
  const dockerClient: DockerWorkspaceExecClient = {
    async exec(input) {
      command = input;
      return {
        exitCode: 0,
        stderr: "",
        stdout: "agent\n"
      };
    }
  };
  const service = createWorkspaceExecService({ dockerClient });

  const result = await service.execCommand("container_1", ["whoami"]);

  assert.deepEqual(command, {
    argv: ["whoami"],
    containerId: "container_1"
  });
  assert.deepEqual(result, {
    exitCode: 0,
    stderr: "",
    stdout: "agent\n"
  });
});

test("workspace exec service rejects shell commands and empty argv", async () => {
  const dockerClient: DockerWorkspaceExecClient = {
    async exec() {
      throw new Error("Docker should not be called");
    }
  };
  const service = createWorkspaceExecService({ dockerClient });

  assert.deepEqual(await service.execCommand("container_1", []), {
    error: {
      code: "WORKSPACE_EXEC_NOT_ALLOWED",
      message: "Command is not allowed"
    }
  });
  assert.deepEqual(await service.execCommand("container_1", ["bash", "-lc", "pwd"]), {
    error: {
      code: "WORKSPACE_EXEC_NOT_ALLOWED",
      message: "Command is not allowed"
    }
  });
});

test("workspace exec service returns typed command failures", async () => {
  const dockerClient: DockerWorkspaceExecClient = {
    async exec() {
      throw new Error("exec failed");
    }
  };
  const service = createWorkspaceExecService({ dockerClient });

  assert.deepEqual(await service.execCommand("container_1", ["whoami"]), {
    error: {
      code: "WORKSPACE_EXEC_FAILED",
      message: "exec failed"
    }
  });
});
