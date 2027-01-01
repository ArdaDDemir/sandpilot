import assert from "node:assert/strict";
import { test } from "node:test";
import { createAgentInput, promptInputFor } from "./agent-input.js";
import { createAgentTerminal, removeTerminalQueries } from "./agent-terminal.js";

/** An agent that draws `screen()` again after every key. */
const createFakeAgent = (
  screen: () => string,
  onKey: (key: string) => void = () => undefined
) => {
  const keys: string[] = [];
  const replies: string[] = [];
  const terminal = createAgentTerminal((reply) => replies.push(reply));
  const draw = () => terminal.write(`\u001b[2J\u001b[H${screen().replaceAll("\n", "\r\n")}`);
  const input = createAgentInput({
    redact: (text) => text.replaceAll("secret", "[redacted]"),
    terminal,
    write: (key) => {
      keys.push(key);
      onKey(key);
      draw();
    }
  });
  draw();

  return { input, keys, replies, terminal };
};

const numbered = (question: string, options: string[]) =>
  [
    "─".repeat(120),
    ` ${question}`,
    ...options.map((option, index) => ` ${index ? " " : "❯"} ${index + 1}. ${option}`),
    "",
    " enter to select · esc to cancel"
  ].join("\n");

test("an answer presses its number, and only once", async () => {
  let asks = 0;
  const { input, keys } = createFakeAgent(
    () => (asks < 2 ? numbered("Delete secret.txt?", ["Yes", "No"]) : "✻ Done"),
    () => (asks += 1)
  );
  const { activity, question } = await input.state();

  assert.equal(activity, "ASKING");
  assert.equal(question?.details, "Delete [redacted].txt?");
  assert.deepEqual(
    question?.options.map(({ label }) => label),
    ["Yes", "No"]
  );

  const questionId = question?.id ?? "";
  // The next question looks the same, and a second click must not answer it.
  const results = await Promise.all([
    input.answer({ option: 0, questionId }),
    input.answer({ option: 0, questionId })
  ]);

  assert.deepEqual(
    results.map((result) => ("error" in result ? result.error.code : result.status)),
    ["AGENT_ANSWER_NOT_SENT", "AGENT_QUESTION_CHANGED"]
  );
  assert.deepEqual(keys, ["1"]);

  const next = await input.state();
  assert.notEqual(next.question?.id, questionId);
  assert.deepEqual(await input.answer({ option: 1, questionId: next.question?.id ?? "" }), {
    status: "SENT"
  });
  assert.deepEqual(keys, ["1", "2"]);
  assert.equal((await input.state()).question, null);
});

test("arrow keys reach an answer before Enter confirms it", async () => {
  const options = ["No, exit", "Yes, I trust this folder"];
  let isOpen = true;
  let selected = 0;
  const { input, keys } = createFakeAgent(
    () =>
      isOpen
        ? [
            "─".repeat(120),
            " Trust this folder?",
            "",
            ...options.map((option, index) => ` ${index === selected ? "❯" : " "} ${option}`),
            "",
            " enter to confirm · esc to cancel"
          ].join("\n")
        : "❯",
    (key) => {
      selected += key === "\u001b[B" ? 1 : 0;
      isOpen &&= key !== "\r";
    }
  );
  const { question } = await input.state();

  assert.deepEqual(await input.answer({ option: 1, questionId: question?.id ?? "" }), {
    status: "SENT"
  });
  assert.deepEqual(keys, ["\u001b[B", "\r"]);
});

test("a button below checkboxes is marked and then pressed", async () => {
  let marked = 0;
  let isSent = false;
  const { input, keys } = createFakeAgent(
    () =>
      isSent
        ? "✻ Done"
        : [
            "─".repeat(120),
            " Which checks should run?",
            ` ${marked ? " " : "❯"} 1. [ ] Lint`,
            "   2. [ ] Tests",
            ` ${marked ? "❯" : " "}    Submit`,
            "",
            " enter to confirm · esc to cancel"
          ].join("\n"),
    (key) => {
      marked = key === "\t" ? 1 : marked;
      isSent = key === "\r" && marked === 1;
    }
  );
  const { question } = await input.state();

  assert.deepEqual(await input.answer({ option: 2, questionId: question?.id ?? "" }), {
    status: "SENT"
  });
  assert.deepEqual(keys, ["\t", "\r"]);
  assert.equal((await input.state()).question, null);
});

test("an answer is not confirmed when the marker does not reach it", async () => {
  const { input, keys } = createFakeAgent(() =>
    ["─".repeat(120), " Trust?", "", " ❯ No, exit", "   Yes", "", " enter to confirm"].join("\n")
  );
  const { question } = await input.state();
  const result = await input.answer({ option: 1, questionId: question?.id ?? "" });

  assert.equal("error" in result && result.error.code, "AGENT_ANSWER_NOT_SENT");
  assert.equal(keys.includes("\r"), false);
});

test("an answer in own words is typed on one line", async () => {
  let typed: string | null = null;
  let isOpen = true;
  const { input, keys } = createFakeAgent(
    () =>
      !isOpen
        ? "❯"
        : typed === null
          ? numbered("Which unit?", ["Minutes", "Type something else"])
          : numbered("Which unit?", ["Minutes", typed || "…"]).replace("select", "submit"),
    (key) => {
      isOpen &&= key !== "\r";
      typed = typed === null ? "" : `${typed}${key}`;
    }
  );
  const { question } = await input.state();
  const questionId = question?.id ?? "";
  const empty = await input.answer({ option: 1, questionId, text: " \u001b\n" });

  assert.equal("error" in empty && empty.error.message, "Write an answer first.");
  assert.deepEqual(keys, []);
  assert.deepEqual(await input.answer({ option: 1, questionId, text: "Days\nor \u001b[Aweeks" }), {
    status: "SENT"
  });
  assert.deepEqual(keys, ["2", "Days or [Aweeks", "\r"]);
});

test("a prompt is pasted and submitted, but never into a question", async () => {
  let isAsking = false;
  const { input, keys, terminal } = createFakeAgent(() =>
    isAsking ? numbered("Continue?", ["Yes", "No"]) : "❯"
  );

  await Promise.all([input.prompt("first"), input.prompt("second")]);
  assert.deepEqual(keys, ["first", "\r", "second", "\r"]);

  terminal.write("\u001b[?2004h");
  await terminal.read();
  await input.prompt("one\ntwo");
  assert.deepEqual(keys.slice(4), ["\u001b[200~one\ntwo\u001b[201~", "\r"]);

  isAsking = true;
  input.write("x");
  const result = await input.prompt("third");
  assert.equal("error" in result && result.error.code, "AGENT_QUESTION_OPEN");
  assert.equal(keys.length, 7);
});

test("pasted text cannot end the paste or press keys", () => {
  assert.equal(promptInputFor("one", true), "one");
  assert.equal(promptInputFor("a\r\nb\u001b[201~\u0003\r", true), "\u001b[200~a\nb[201~\n\u001b[201~");
  assert.equal(promptInputFor("a\r\nb", false), "a\nb");
  assert.equal(promptInputFor("ğüş 🛩\tx", true), "ğüş 🛩\tx");
});

test("the state follows the screen, and typing is not work", async (context) => {
  let screen = "";
  const { input, terminal } = createFakeAgent(() => screen);
  const show = async (next: string) => {
    screen = next;
    input.write("");
    await terminal.read();
  };

  // An agent that has not drawn anything yet is starting.
  assert.equal((await input.state()).activity, "WORKING");
  await show("✻ Cooking… (3s · esc to interrupt)\n❯");
  assert.equal((await input.state()).activity, "WORKING");
  // Between two steps, the hint can be missing for a moment.
  await show("● Edited app.js\n❯");
  assert.equal((await input.state()).activity, "WORKING");

  context.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2_000 });
  assert.equal((await input.state()).activity, "WAITING");
  await show("● Edited app.js\n❯ typing");
  assert.equal((await input.state()).activity, "WAITING");
  // A prompt is work, also before the agent draws anything new.
  context.mock.timers.reset();
  await input.prompt("Go on");
  assert.equal((await input.state()).activity, "WORKING");
});

test("the runner answers requests to the terminal, and browsers do not see them", async () => {
  const { replies, terminal } = createFakeAgent(() => "ready");

  terminal.write("\u001b[6n\u001b[c");
  await terminal.read();
  assert.deepEqual(replies, ["\u001b[1;6R", "\u001b[?1;2c"]);
  assert.equal(
    removeTerminalQueries(
      "a\u001b[6n\u001b[c\u001b[>c\u001b[>0q\u001b[?2026$p\u001b[?u\u001bP+q544e\u001b\\b\u001b[31mred\u001b[2J"
    ),
    "ab\u001b[31mred\u001b[2J"
  );
});

test("the screen keeps its size and its colours", async () => {
  const { terminal } = createFakeAgent(() => "");

  terminal.resize(20, 3);
  terminal.write("\r\none\r\ntwo\r\n\u001b[48;5;237mthree\u001b[0m");
  const screen = await terminal.read();

  assert.deepEqual(screen.lines, ["one", "two", "three"]);
  assert.equal(screen.columns, 20);
  assert.equal(screen.backgroundAt(2, 1), 237);
  assert.notEqual(screen.backgroundAt(1, 1), 237);

  terminal.write("\u001b[2J\u001b[H");
  terminal.write("日本 \u001b[90mgrey\u001b[0m\r\n\u001b[2mdim\u001b[0m no\r\nA \u001b[2mb c\u001b[0m");
  const colors = await terminal.read();

  // The positions are those in the text, where a wide character counts once.
  assert.deepEqual([0, 1, 2].map(colors.weakEndAt), [3, -1, 2]);
});
