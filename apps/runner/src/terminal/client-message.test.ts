import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTerminalClientMessage } from "./client-message.js";
import { createExecResizer } from "./exec-resizer.js";

test("terminal messages are parsed", () => {
  assert.deepEqual(parseTerminalClientMessage('{"type":"input","data":"ls\\n"}'), {
    data: "ls\n",
    type: "input"
  });
  assert.deepEqual(parseTerminalClientMessage('{"type":"resize","cols":80,"rows":24}'), {
    cols: 80,
    rows: 24,
    type: "resize"
  });
});

test("malformed terminal messages are rejected instead of throwing", () => {
  for (const raw of [
    "",
    "null",
    "[]",
    "5",
    '{"type":"input"}',
    '{"type":"input","data":5}',
    '{"type":"resize","cols":0,"rows":24}',
    '{"type":"resize","cols":80.5,"rows":24}',
    '{"type":"resize","cols":80,"rows":"24"}',
    '{"type":"other"}'
  ]) {
    assert.equal(parseTerminalClientMessage(raw), null, raw);
  }
});

test("resizing retries until the exec has started", async () => {
  const applied: Array<{ h: number; w: number }> = [];
  let calls = 0;
  const resize = createExecResizer(
    {
      async resize(size) {
        calls += 1;

        if (calls < 3) {
          throw new Error("exec process is not started");
        }

        applied.push(size);
      }
    },
    1
  );

  await resize(120, 40);
  assert.deepEqual(applied, [{ h: 40, w: 120 }]);
});

test("resizing an exec that has ended never rejects", async () => {
  const resize = createExecResizer(
    {
      async resize() {
        throw new Error("no such exec");
      }
    },
    1
  );

  await resize(80, 24);
});
