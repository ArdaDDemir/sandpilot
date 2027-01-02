import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWorkspacePreviewService,
  type DockerWorkspacePreviewClient
} from "./preview-service.js";

test("workspace preview service validates ports before Docker calls", async () => {
  let called = false;
  const dockerClient: DockerWorkspacePreviewClient = {
    async fetchHttp() {
      called = true;
      throw new Error("not used");
    },
    async isContainerRunning() {
      called = true;
      return true;
    },
    async isPortListening() {
      called = true;
      return true;
    },
    async readListeningPorts() {
      throw new Error("not used");
    }
  };
  const service = createWorkspacePreviewService({ dockerClient });

  assert.deepEqual(await service.verifyPort("container_1", 70000), {
    error: {
      code: "INVALID_PREVIEW_PORT",
      message: "Preview port must be between 1 and 65535"
    }
  });
  assert.equal(called, false);
});

test("workspace preview service reports running only when container and port are ready", async () => {
  const calls: unknown[] = [];
  const dockerClient: DockerWorkspacePreviewClient = {
    async fetchHttp() {
      throw new Error("not used");
    },
    async isContainerRunning(containerId) {
      calls.push({
        containerId,
        op: "inspect"
      });
      return true;
    },
    async isPortListening(input) {
      calls.push(input);
      return true;
    },
    async readListeningPorts() {
      throw new Error("not used");
    }
  };
  const service = createWorkspacePreviewService({ dockerClient });

  assert.deepEqual(await service.verifyPort("container_1", 3000), {
    internalPort: 3000,
    status: "RUNNING"
  });
  assert.deepEqual(calls, [
    {
      containerId: "container_1",
      op: "inspect"
    },
    {
      containerId: "container_1",
      internalPort: 3000
    }
  ]);
});

test("workspace preview service returns ERROR when the internal port is not listening", async () => {
  const service = createWorkspacePreviewService({
    dockerClient: {
      async fetchHttp() {
        throw new Error("not used");
      },
      async isContainerRunning() {
        return true;
      },
      async isPortListening() {
        return false;
      },
      async readListeningPorts() {
        throw new Error("not used");
      }
    }
  });

  assert.deepEqual(await service.verifyPort("container_1", 3000), {
    internalPort: 3000,
    message: "No process is listening on port 3000 inside the workspace",
    status: "ERROR"
  });
});

test("workspace preview service proxies paths through Docker client", async () => {
  const service = createWorkspacePreviewService({
    dockerClient: {
      async fetchHttp(input) {
        assert.deepEqual(input, {
          containerId: "container_1",
          internalPort: 3000,
          path: "/hello?name=sandpilot"
        });
        return {
          body: Buffer.from("ok"),
          headers: {
            "content-type": "text/plain"
          },
          statusCode: 200
        };
      },
      async isContainerRunning() {
        return true;
      },
      async isPortListening() {
        return true;
      },
      async readListeningPorts() {
        throw new Error("not used");
      }
    }
  });

  assert.deepEqual(await service.fetchPreview("container_1", 3000, "/hello?name=sandpilot"), {
    bodyBase64: Buffer.from("ok").toString("base64"),
    headers: {
      "content-type": "text/plain"
    },
    statusCode: 200
  });
});
