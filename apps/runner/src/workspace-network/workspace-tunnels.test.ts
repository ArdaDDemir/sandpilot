import assert from "node:assert/strict";
import { test } from "node:test";
import type { Tunnel } from "./tunnel.js";
import { createWorkspaceTunnels } from "./workspace-tunnels.js";

const createTunnels = (state: { fail?: boolean; running: boolean | null }) => {
  const opened: Tunnel[] = [];
  let open = 0;
  const tunnels = createWorkspaceTunnels({
    firstRetryMs: 5,
    isContainerRunning: async () => state.running,
    onConnection: () => undefined,
    async openTunnel() {
      if (state.fail) {
        throw new Error("no Node.js");
      }

      let close = () => undefined as void;
      const closed = new Promise<void>((resolve) => {
        close = resolve;
      }).then(() => {
        open -= 1;
      });
      const tunnel = { close, closed, ready: Promise.resolve() };
      open += 1;
      opened.push(tunnel);
      return tunnel;
    }
  });

  return { opened, openCount: () => open, tunnels };
};

const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

test("users of one container share a tunnel, and the last one closes it", async () => {
  const { opened, openCount, tunnels } = createTunnels({ running: true });
  const [first, second] = await Promise.all([tunnels.hold("a"), tunnels.hold("a")]);

  first?.();
  first?.();
  await settle();
  assert.equal(openCount(), 1);
  second?.();
  await settle();
  assert.equal(openCount(), 0);
  assert.equal(opened.length, 1);
});

test("a broken tunnel opens again while the container runs", async () => {
  const state = { running: true };
  const { opened, openCount, tunnels } = createTunnels(state);

  await tunnels.keep("a");
  opened[0]?.close();
  await settle();
  assert.equal(openCount(), 1);

  state.running = false;
  opened[1]?.close();
  await settle();
  assert.equal(openCount(), 0);

  state.running = true;
  await settle(300);
  assert.equal(openCount(), 1);
  tunnels.forget("a");
  await settle();
  assert.equal(openCount(), 0);
  assert.equal(tunnels.isKept("a"), false);
});

test("a tunnel that does not open is reported, and a deleted container is forgotten", async () => {
  const state: { fail: boolean; running: boolean | null } = { fail: true, running: true };
  const { openCount, tunnels } = createTunnels(state);

  await assert.rejects(tunnels.hold("a"), /no Node\.js/);
  await assert.rejects(tunnels.keep("b"), /no Node\.js/);
  state.running = null;
  state.fail = false;
  await settle();
  assert.equal(tunnels.isKept("b"), false);
  assert.equal(openCount(), 0);
});
