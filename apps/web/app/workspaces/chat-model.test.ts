import assert from "node:assert/strict";
import test from "node:test";
import type { AgentChatEntry } from "@sandpilot/shared";
import {
  changedLinesOf,
  chatBlocksFrom,
  isLongMessage,
  isRecorded,
  isSending,
  lastUserMessageIn,
  mergeChat,
  stepStateOf,
  stepVerbOf,
  type ChatStep
} from "./[id]/chat-model";

const message = (id: string, text = id, role: "agent" | "user" = "agent"): AgentChatEntry => ({
  at: null,
  id,
  kind: "message",
  role,
  text
});

const notice = (id: string, text: string): AgentChatEntry => ({ at: null, id, kind: "notice", text });

const step = (id: string, changes: Partial<ChatStep> = {}): ChatStep => ({
  action: "edit",
  at: null,
  diff: null,
  id,
  kind: "step",
  output: null,
  status: "RUNNING",
  subject: "app.js",
  tool: "Edit",
  ...changes
});

const add = (current: Parameters<typeof mergeChat>[0], entries: AgentChatEntry[], reset = false) =>
  mergeChat(current, { entries, reset });

test("a conversation grows, and results complete their steps", () => {
  const first = add([], [message("a", "Hello"), step("b", { diff: "+new" })]);
  const second = add(first, [
    { diff: null, id: "b", kind: "result", output: "Done", status: "DONE" },
    { diff: null, id: "unknown", kind: "result", output: "x", status: "DONE" },
    message("a", "Hello there")
  ]);

  assert.deepEqual(second, [
    message("a", "Hello there"),
    step("b", { diff: "+new", output: "Done", status: "DONE" })
  ]);
  // Nothing new keeps the same list, so nothing is drawn again.
  assert.equal(add(second, []), second);
  assert.deepEqual(add(second, [message("c")], true), [message("c")]);
  assert.deepEqual(add(second, [], true), []);
});

test("a notice is not repeated", () => {
  const items = add(
    [],
    [notice("a", "Limit reached"), notice("b", "Limit reached"), message("c"), notice("d", "Limit reached")]
  );

  assert.deepEqual(items.map(({ id }) => id), ["a", "c", "d"]);
});

test("steps between two messages belong together", () => {
  const blocks = chatBlocksFrom(
    add([], [message("a"), step("b"), step("c"), message("d"), step("e")])
  );

  assert.deepEqual(
    blocks.map((block) => (block.kind === "steps" ? block.steps.map(({ id }) => id) : block.id)),
    ["a", ["b", "c"], "d", ["e"]]
  );
});

test("a step says what happened to it", () => {
  const running = step("a");

  assert.equal(stepStateOf(running, true), "running");
  assert.equal(stepStateOf(running, false), "stopped");
  assert.equal(stepStateOf(step("a", { status: "FAILED" }), true), "failed");
  assert.equal(stepVerbOf(running, "running"), "Editing");
  assert.equal(stepVerbOf(running, "done"), "Edited");
  assert.equal(stepVerbOf(running, "failed"), "Edit");
  assert.deepEqual(changedLinesOf(step("a", { diff: " same\n-old\n+new\n+more" })), {
    added: 2,
    removed: 1
  });
  assert.equal(changedLinesOf(running), null);
  assert.equal(changedLinesOf(step("a", { diff: "+new", status: "FAILED" })), null);
});

test("only a long message is shortened", () => {
  assert.equal(isLongMessage("Show the minutes until departure"), false);
  assert.equal(isLongMessage(Array(14).fill("line").join("\n")), false);
  assert.equal(isLongMessage(Array(15).fill("line").join("\n")), true);
  assert.equal(isLongMessage("word ".repeat(200)), true);
});

test("a sent prompt is shown until the agent has recorded it", () => {
  const prompt = { after: "a", sentAt: 1_000, text: "Go on" };
  const before = add([], [message("a", "Hello", "user"), message("b")]);
  const after = add(before, [message("c", "Go on", "user")]);

  assert.equal(isSending(prompt, before, false, 2_000), true);
  assert.equal(isSending(prompt, before, true, 60_000), true);
  assert.equal(isSending(prompt, before, false, 60_000), false);
  assert.equal(isSending(prompt, after, true, 2_000), false);
  assert.equal(isRecorded(prompt, before), false);
  assert.equal(isRecorded(prompt, after), true);
  assert.equal(lastUserMessageIn(before), "a");

  // The first task of a session, and /clear, which starts another conversation.
  assert.equal(isRecorded({ ...prompt, after: null }, []), false);
  assert.equal(isRecorded({ ...prompt, after: null }, before), true);
  assert.equal(isRecorded(prompt, []), false);
  assert.equal(isRecorded(prompt, add([], [message("d", "/clear", "user")])), true);
});
