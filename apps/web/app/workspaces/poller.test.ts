import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createPoller } from "./[id]/poller";

const settle = () => new Promise((resolve) => setImmediate(resolve));

const start = (context: TestContext, results: Array<number | null>) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const runs: number[] = [];
  const poller = createPoller(async () => {
    runs.push(Date.now());
    return results.shift() ?? null;
  });
  const pass = async (ms: number) => {
    context.mock.timers.tick(ms);
    await settle();
  };

  return { pass, poller, runs };
};

test("a task is repeated for as long as it asks for it", async (context) => {
  const { pass, poller, runs } = start(context, [100, 100, null]);
  poller.poke();

  for (let step = 0; step < 10; step += 1) {
    await pass(50);
  }

  assert.deepEqual(runs.length, 3);
  // A poke starts it again.
  poller.poke(20);
  await pass(20);
  assert.equal(runs.length, 4);
});

test("pokes that come together cause one run, at the earliest time", async (context) => {
  const { pass, poller, runs } = start(context, []);
  poller.poke(500);
  poller.poke(100);
  poller.poke(300);
  await pass(99);
  assert.equal(runs.length, 0);
  await pass(1);
  await pass(1_000);
  assert.equal(runs.length, 1);
});

test("a poke during a run leads to another run", async (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const finish: Array<(next: null) => void> = [];
  const poller = createPoller(() => new Promise<null>((resolve) => finish.push(resolve)));
  poller.poke();
  context.mock.timers.tick(0);
  poller.poke(50);
  context.mock.timers.tick(200);
  // Two runs at the same time could bring their answers in the wrong order.
  assert.equal(finish.length, 1);

  finish[0]?.(null);
  await settle();
  context.mock.timers.tick(0);
  assert.equal(finish.length, 2);

  poller.stop();
  finish[1]?.(null);
  await settle();
  poller.poke();
  context.mock.timers.tick(1_000);
  assert.equal(finish.length, 2);
});
