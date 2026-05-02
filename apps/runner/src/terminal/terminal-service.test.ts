import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createTerminalService,
  type DockerTerminalClient,
  type DockerTerminalSession
} from "./terminal-service.js";

class FakeTerminalSession implements DockerTerminalSession {
  closed = false;
  input = "";
  resizes: Array<{ cols: number; rows: number }> = [];

  close() {
    this.closed = true;
  }

  resize(cols: number, rows: number) {
    this.resizes.push({ cols, rows });
  }

  write(data: string) {
    this.input += data;
  }
}

test("terminal service opens an agent bash shell in /workspace", async () => {
  const session = new FakeTerminalSession();
  const calls: unknown[] = [];
  const dockerClient: DockerTerminalClient = {
    async openShell(input) {
      calls.push(input);
      input.onData("agent\r\n/workspace\r\n");
      return session;
    }
  };
  const service = createTerminalService({ dockerClient });
  const outputs: string[] = [];

  const opened = await service.openTerminal({
    containerId: "container_1",
    onData(data) {
      outputs.push(data);
    }
  });

  opened.write("whoami\n");
  opened.resize(100, 32);
  opened.close();

  const [call] = calls as Array<{
    command: string[];
    containerId: string;
    onClose: () => void;
    onData: (data: string) => void;
    user: string;
    workingDir: string;
  }>;
  assert.deepEqual(
    {
      command: call.command,
      containerId: call.containerId,
      user: call.user,
      workingDir: call.workingDir
    },
    {
      command: ["/bin/bash"],
      containerId: "container_1",
      user: "agent",
      workingDir: "/workspace"
    }
  );
  assert.equal(typeof call.onClose, "function");
  assert.equal(typeof call.onData, "function");
  assert.deepEqual(outputs, ["agent\r\n/workspace\r\n"]);
  assert.equal(session.input, "whoami\n");
  assert.deepEqual(session.resizes, [{ cols: 100, rows: 32 }]);
  assert.equal(session.closed, true);
});
