import assert from "node:assert/strict";
import { test } from "node:test";
import { createAgentInput, promptInputFor } from "./agent-input.js";
import { createAgentTerminal, removeTerminalQueries } from "./agent-terminal.js";

const pasteMode = "\u001b[?2004h";

/** An agent that draws `screen()` again after every key. */
const createFakeAgent = (
  screen: () => string,
  onKey: (key: string) => void = () => undefined,
  isReady = true
) => {
  const keys: string[] = [];
  const replies: string[] = [];
  const terminal = createAgentTerminal((reply) => replies.push(reply));
  const draw = () => terminal.write(`\u001b[2J\u001b[H${screen().replaceAll("\n", "\r\n")}`);
  const input = createAgentInput({
    redact: (text) => text.replaceAll("secret", "[redacted]"),
    startTimeout: 1_000,
    terminal,
    write: (key) => {
      keys.push(key);
      onKey(key);
      void draw();
    }
  });
  void terminal.write(isReady ? pasteMode : "");
  void draw();

  return { input, keys, replies, terminal };
};

/** Agents draw a rule above the line for the next prompt. */
const inputWith = (text = "", mark = "❯") => `${"─".repeat(40)}\n${mark} ${text}`;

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
  // A terminal that gets and loses the focus does not press a key.
  input.write("\u001b[I");
  input.write("\u001b[O");
  assert.deepEqual(keys, []);
  // The next question looks the same, and a second click must not answer it.
  const results = await Promise.all([
    input.answer({ option: 0, questionId }),
    input.answer({ option: 0, questionId })
  ]);

  assert.deepEqual(
    results.map((result) => ("error" in result ? result.error.code : result.status)),
    ["AGENT_INPUT_NOT_SENT", "AGENT_QUESTION_CHANGED"]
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

  assert.equal("error" in result && result.error.code, "AGENT_INPUT_NOT_SENT");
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
  let typed = "";
  const { input, keys } = createFakeAgent(
    () => (isAsking ? numbered("Continue?", ["Yes", "No"]) : `✻ Done\n${inputWith(typed)}`),
    (key) => {
      typed = key === "\r" ? "" : key;
      isAsking ||= key.startsWith("third");
    }
  );

  await Promise.all([input.prompt("first"), input.prompt("second")]);
  assert.deepEqual(keys, ["first ", "\r", "second ", "\r"]);
  assert.deepEqual(await input.prompt("one\ntwo"), { status: "SENT" });
  assert.deepEqual(keys.slice(4), ["\u001b[200~one\ntwo \u001b[201~", "\r"]);

  // The agent asks right after the text was typed, so Enter would answer "Yes".
  for (const text of ["third", "fourth"]) {
    const result = await input.prompt(text);
    assert.equal("error" in result && result.error.code, "AGENT_QUESTION_OPEN");
  }

  assert.deepEqual(keys.slice(6), ["third "]);
});

test("a prompt waits until the agent has started, and is sent again when it stays", async () => {
  let enters = 0;
  let typed = "";
  const { input, keys, terminal } = createFakeAgent(
    () => inputWith(typed, "›"),
    (key) => {
      // The first Enter only adds a line.
      typed = key !== "\r" ? key : ++enters < 2 ? `${typed}\n` : "";
    },
    false
  );
  const early = input.prompt("early");

  setTimeout(() => void terminal.write(pasteMode), 120);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(keys, []);
  assert.deepEqual(await early, { status: "SENT" });
  assert.deepEqual(keys, ["early ", "\r", "\r"]);

  // Two have no input, only an earlier message. The last one does not show what is typed.
  for (const [screen, pressed] of [
    ["Segmentation fault", 0],
    ["❯ Fix it\n● Done", 0],
    [inputWith("Ask anything"), 1]
  ] as const) {
    const agent = createFakeAgent(() => screen);
    const result = await agent.input.prompt("lost");
    assert.equal("error" in result && result.error.code, "AGENT_INPUT_NOT_SENT");
    assert.equal(agent.keys.length, pressed);
  }
});

test("pasted text cannot end the paste or press keys", () => {
  assert.equal(promptInputFor("one"), "one ");
  assert.equal(
    promptInputFor("a\r\nb\u001b[201~\u0003\r"),
    "\u001b[200~a\nb[201~\n \u001b[201~"
  );
  assert.equal(promptInputFor("ğüş 🛩\tx"), "ğüş 🛩\tx ");
});

test("the state follows the screen, and typing is not work", async (context) => {
  let screen = "";
  const { input, terminal } = createFakeAgent(
    () => screen,
    (key) => {
      // What is typed stays in the input until Enter.
      screen = key ? `● Edited app.js\n${inputWith(key.trim())}` : screen;
    }
  );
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
  await show(`● Edited app.js\n${inputWith()}`);
  assert.equal((await input.state()).activity, "WORKING");

  context.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2_000 });
  assert.equal((await input.state()).activity, "WAITING");
  await show(`● Edited app.js\n${inputWith("typing")}`);
  assert.equal((await input.state()).activity, "WAITING");
  // A prompt is work, also before the agent draws anything new.
  context.mock.timers.reset();
  assert.deepEqual(await input.prompt("Go on"), { status: "SENT" });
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

test("no output keeps the runner busy for long", async () => {
  const { terminal } = createFakeAgent(() => "");
  const start = Date.now();

  // Each of these would otherwise run two billion times.
  for (const final of ["b", "I", "Z", "L", "M", "S", "T"]) {
    await terminal.write(`x\u001b[2147483647${final}`);
  }

  await terminal.write("\u001b[2J\u001b[Hab\u001b[3b\r\ncd\u001b[H\u001b[1L");
  assert.deepEqual((await terminal.read()).lines.slice(0, 3), ["", "abbbb", "cd"]);

  // Other work gets its turn while a long output is drawn.
  let turns = 0;
  const timer = setInterval(() => (turns += 1), 1);
  await terminal.write("\u001b[40S".repeat(20_000));
  clearInterval(timer);

  assert.ok(turns > 3, String(turns));
  assert.ok(Date.now() - start < 10_000);
});
