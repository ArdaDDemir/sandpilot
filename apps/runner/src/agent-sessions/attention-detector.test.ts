import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { AgentSessionManager, type DockerAgentSessionClient } from "./agent-session-manager.js";
import { createAttentionDetector } from "./attention-detector.js";

const createDetector = (context: TestContext) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  let count = 0;
  const detector = createAttentionDetector({ onAttention: () => (count += 1) });

  return {
    count: () => count,
    detector,
    wait: (ms: number) => context.mock.timers.tick(ms),
    work(seconds: number) {
      for (let second = 0; second < seconds; second += 1) {
        context.mock.timers.tick(1_000);
        detector.output();
      }
    }
  };
};

test("an agent that worked and went quiet needs attention once", (context) => {
  const { count, detector, wait, work } = createDetector(context);

  detector.input("fix the bug\r");
  work(10);
  wait(4_900);
  assert.equal(count(), 0);
  wait(200);
  assert.equal(count(), 1);
  wait(60_000);
  assert.equal(count(), 1);
  detector.input("y");
  work(10);
  wait(5_000);
  assert.equal(count(), 2);
});

test("a pause in the middle of the work does not hide the end of it", (context) => {
  const { count, detector, wait, work } = createDetector(context);

  detector.input("\r");
  work(5);
  wait(6_000);
  work(5);
  wait(6_000);
  assert.equal(count(), 2);
});

test("starting, typing, short answers and stopped sessions are ignored", (context) => {
  const { count, detector, wait, work } = createDetector(context);

  work(10);
  wait(10_000);

  for (let key = 0; key < 20; key += 1) {
    wait(500);
    detector.input("a");
    detector.output();
  }

  wait(10_000);
  detector.input("\r");
  work(2);
  wait(10_000);
  work(10);
  detector.stop();
  wait(10_000);
  assert.equal(count(), 0);
});

test("an agent that started with a task needs no input first", (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  let count = 0;
  const detector = createAttentionDetector({ onAttention: () => (count += 1), prompted: true });

  for (let second = 0; second < 5; second += 1) {
    detector.output();
    context.mock.timers.tick(1_000);
  }

  context.mock.timers.tick(5_000);
  assert.equal(count, 1);
});

test("the session manager reports attention and unexpected ends, not its own stops", async () => {
  const sessions: Array<Parameters<DockerAgentSessionClient["openAgent"]>[0]> = [];
  const manager = new AgentSessionManager({
    attention: { minimumWorkMs: 0, quietMs: 10 },
    dockerClient: {
      async commandExists() {
        return true;
      },
      async isContainerRunning() {
        return true;
      },
      async openAgent(input) {
        sessions.push(input);
        return { close: () => input.onClose(), resize() {}, write() {} };
      }
    }
  });
  const notices: unknown[] = [];
  const unsubscribe = manager.onNotice((notice) => notices.push(notice));
  const start = (agentSessionId: string) =>
    manager.start({
      agentSessionId,
      containerId: "container_1",
      credential: null,
      provider: "CLAUDE",
      providerSessionId: agentSessionId,
      workspaceId: "workspace_1"
    });

  await start("first");
  manager.write("first", "go\r");
  sessions[0]?.onData("working");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(notices, [{ agentSessionId: "first", type: "attention" }]);

  sessions[0]?.onData(`\u001b[2J\u001b[H${"─".repeat(120)}\r\n ❯ 1. Yes\r\n   2. No\r\n esc to cancel`);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(notices[1], { agentSessionId: "first", asking: true, type: "attention" });

  sessions[0]?.onClose();
  assert.deepEqual(notices[2], { agentSessionId: "first", type: "ended" });

  await start("second");
  manager.stop("second");
  unsubscribe();
  await start("third");
  sessions[2]?.onClose();
  assert.equal(notices.length, 3);
});
