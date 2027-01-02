import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { sanitizeAgentOutput } from "../agent-sessions/agent-output.js";
import { createAgentChatReader } from "./agent-chat-reader.js";
import { outputFrom } from "./chat-format.js";
import { chatScript } from "./chat-script.js";
import { claudeEntries } from "./claude-chat.js";
import { codexEntries } from "./codex-chat.js";
import { openCodeEntries } from "./opencode-chat.js";

const time = "2027-01-01T18:28:17.686Z";
const user = (id: string, content: unknown, more = {}) => ({ content, id, time, type: "user", ...more });
const assistant = (id: string, block: unknown, more = {}) => ({
  content: [block],
  id,
  time,
  type: "assistant",
  ...more
});

/** Leaves out what is the same in most entries. */
const brief = (entries: ReturnType<typeof claudeEntries>) =>
  entries.map((entry) =>
    Object.fromEntries(
      Object.entries(entry).filter(([key, value]) => key !== "at" && value !== null)
    )
  );

test("a conversation of Claude Code becomes messages, steps and results", () => {
  const entries = claudeEntries([
    user("1", "Show minutes"),
    assistant("2", { thinking: "Hm", type: "thinking" }),
    assistant("3", { text: "I look at the **files** first.", type: "text" }),
    assistant("4", {
      id: "tool_1",
      input: { command: "npm test", description: "Run the tests" },
      name: "Bash",
      type: "tool_use"
    }),
    user("5", [
      {
        content: "\u001b[31mfailed\u001b[0m\r\n10%\r20%\rdone\n",
        is_error: true,
        tool_use_id: "tool_1",
        type: "tool_result"
      }
    ]),
    assistant("6", {
      id: "tool_2",
      input: {
        file_path: "/workspace/.sandpilot/worktrees/fix-a/src/app.js",
        new_string: "minutes\n",
        old_string: "seconds\n"
      },
      name: "Edit",
      type: "tool_use"
    }),
    user("7", [{ content: "Updated.", tool_use_id: "tool_2", type: "tool_result" }], {
      toolResult: {
        patch: [
          { lines: [" a", "-seconds", "+minutes"] },
          { lines: ["+end"] }
        ]
      }
    })
  ]);

  assert.deepEqual(brief(entries), [
    { id: "1", kind: "message", role: "user", text: "Show minutes" },
    { id: "3", kind: "message", role: "agent", text: "I look at the **files** first." },
    {
      action: "run",
      id: "tool_1",
      kind: "step",
      status: "RUNNING",
      subject: "npm test",
      tool: "Bash"
    },
    { id: "tool_1", kind: "result", output: "failed\ndone", status: "FAILED" },
    {
      action: "edit",
      diff: "-seconds\n+minutes",
      id: "tool_2",
      kind: "step",
      status: "RUNNING",
      subject: "src/app.js",
      tool: "Edit"
    },
    {
      diff: " a\n-seconds\n+minutes\n+end",
      id: "tool_2",
      kind: "result",
      output: "Updated.",
      status: "DONE"
    }
  ]);
  assert.equal("at" in entries[0]! && entries[0].at, time);
});

test("commands, interruptions and errors of Claude Code are not messages", () => {
  const tool = (id: string, name: string, input: unknown) =>
    assistant(id, { id: `tool_${id}`, input, name, type: "tool_use" });

  assert.deepEqual(
    brief(
      claudeEntries([
        user("1", "<command-name>/model</command-name>\n<command-args>opus</command-args>"),
        {
          content: "<local-command-stdout>Set model to Opus</local-command-stdout>",
          id: "2",
          subtype: "local_command",
          time,
          type: "system"
        },
        { content: "", id: "3", subtype: "turn_duration", time, type: "system" },
        user("4", "<bash-input>git status</bash-input>"),
        user("5", "<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>"),
        user("6", [
          {
            content: "The user doesn't want to proceed with this tool use. …",
            is_error: true,
            tool_use_id: "tool_a",
            type: "tool_result"
          }
        ]),
        user("7", [
          {
            content:
              "The user doesn't want to proceed … this call was stopped while running, not refused",
            is_error: true,
            tool_use_id: "tool_b",
            type: "tool_result"
          }
        ]),
        user("8", [{ text: "[Request interrupted by user for tool use]", type: "text" }]),
        assistant("9", { text: "Credit balance is too low", type: "text" }, { error: true }),
        user("10", "A long summary", { subtype: "compact_boundary" }),
        user("11", "<task-notification>\n<summary>Build finished</summary></task-notification>"),
        user("12", [
          { text: "Look at this<system-reminder>internal</system-reminder>", type: "text" },
          { source: {}, type: "image" }
        ])
      ])
    ),
    [
      { id: "1", kind: "message", role: "user", text: "/model opus" },
      { id: "2", kind: "notice", text: "Set model to Opus" },
      { id: "4", kind: "message", role: "user", text: "! git status" },
      { id: "5", kind: "notice", text: "clean" },
      { id: "tool_a", kind: "result", output: "You refused this.", status: "FAILED" },
      { id: "tool_b", kind: "result", output: "Stopped.", status: "FAILED" },
      { id: "8", kind: "notice", text: "You interrupted the agent." },
      { id: "9", kind: "notice", text: "Credit balance is too low" },
      { id: "10", kind: "notice", text: "Claude Code summarized the conversation so far." },
      { id: "11", kind: "notice", text: "Build finished" },
      { id: "12", kind: "message", role: "user", text: "Look at this" },
      { id: "12-1", kind: "message", role: "user", text: "[Image]" }
    ]
  );

  const steps = claudeEntries([
    tool("1", "Grep", { path: "/workspace/src", pattern: "unit" }),
    tool("2", "WebSearch", { query: "date formats" }),
    tool("3", "Agent", { description: "Check the tests", prompt: "…" }),
    tool("4", "AskUserQuestion", { questions: [{ question: "Which unit?" }] }),
    tool("5", "TodoWrite", {
      todos: [
        { content: "Read", status: "completed" },
        { content: "Write", status: "pending" }
      ]
    }),
    tool("6", "mcp__github__list_issues", { owner: "octocat" }),
    tool("7", "ExitPlanMode", { plan: "# Plan" })
  ]).filter((entry) => entry.kind === "step");

  assert.deepEqual(
    steps.map(({ action, subject, tool: name }) => [action, name, subject]),
    [
      ["search", "Grep", "unit in src"],
      ["web", "WebSearch", "date formats"],
      ["delegate", "Agent", "Check the tests"],
      ["ask", "AskUserQuestion", "Which unit?"],
      ["plan", "TodoWrite", "✓ Read\n○ Write"],
      ["other", "github: list_issues", "octocat"],
      ["plan", "ExitPlanMode", ""]
    ]
  );
});

test("answers to questions of Claude Code are shown with their question", () => {
  const [entry] = claudeEntries([
    user("1", [{ content: "Your questions have been answered: …", tool_use_id: "t", type: "tool_result" }], {
      toolResult: { answers: { "Which checks?": "Lint, Tests", "Which unit?": "Minutes" } }
    })
  ]);

  assert.equal(
    entry?.kind === "result" && entry.output,
    "Which checks? Lint, Tests\nWhich unit? Minutes"
  );
});

test("items of Codex become entries", () => {
  const item = (content: Record<string, unknown>) => ({ item: content, time, type: "item_completed" });

  assert.deepEqual(
    brief(
      codexEntries([
        item({ content: [{ text: "Show minutes", type: "text" }], id: "1", type: "UserMessage" }),
        item({ content: [{ text: "First the files.", type: "Text" }], id: "2", type: "AgentMessage" }),
        item({
          aggregated_output: "app.js\n",
          command: ["/bin/bash", "-lc", "ls"],
          exit_code: 0,
          id: "3",
          status: "completed",
          type: "CommandExecution"
        }),
        item({
          aggregated_output: "",
          command: ["/bin/bash", "-lc", "false"],
          exit_code: 1,
          id: "4",
          status: "failed",
          type: "CommandExecution"
        }),
        item({
          changes: {
            "/workspace/.sandpilot/worktrees/fix-b/app.js": {
              type: "update",
              unified_diff: "@@ -1,2 +1,2 @@\n-seconds\n+minutes\n end\n"
            },
            "/workspace/new.js": { content: "one\ntwo\n", type: "add" }
          },
          id: "5",
          status: "completed",
          type: "FileChange"
        }),
        item({ arguments: { path: "/a" }, id: "6", server: "files", status: "failed", tool: "open", type: "McpToolCall" }),
        { reason: "interrupted", time, turn_id: "7", type: "turn_aborted" },
        { error: { message: '{"error":{"message":"No credit"}}' }, time, turn_id: "8", type: "task_complete" },
        { error: { message: "Offline" }, time, turn_id: "9", type: "task_complete" },
        { last_agent_message: "Done", time, turn_id: "10", type: "task_complete" }
      ])
    ),
    [
      { id: "1", kind: "message", role: "user", text: "Show minutes" },
      { id: "2", kind: "message", role: "agent", text: "First the files." },
      { action: "run", id: "3", kind: "step", output: "app.js", status: "DONE", subject: "ls", tool: "shell" },
      { action: "run", id: "4", kind: "step", status: "FAILED", subject: "false", tool: "shell" },
      {
        action: "edit",
        diff: " app.js\n-seconds\n+minutes\n end\n new.js\n+one\n+two",
        id: "5",
        kind: "step",
        status: "DONE",
        subject: "app.js, new.js",
        tool: "apply_patch"
      },
      { action: "other", id: "6", kind: "step", status: "FAILED", subject: "/a", tool: "files: open" },
      { id: "7-end", kind: "notice", text: "You interrupted the agent." },
      { id: "8-end", kind: "notice", text: "No credit" },
      { id: "9-end", kind: "notice", text: "Offline" }
    ]
  );
});

test("records of OpenCode become entries", () => {
  const part = (id: string, name: string, state: unknown) => ({ id, name, role: "assistant", state, time: 1, type: "tool" });

  assert.deepEqual(
    brief(
      openCodeEntries([
        { id: "1", role: "user", text: "Show minutes", time: 1798828094240 },
        { id: "2-0", role: "assistant", text: "First the files.", time: 1, type: "text" },
        part("2-1", "shell", {
          content: [{ text: "x\n", type: "text" }],
          input: { command: "ls" },
          metadata: { exit: 7 },
          status: "completed"
        }),
        part("2-2", "edit", {
          content: [{ text: "Edited app.js", type: "text" }],
          input: { filePath: "/workspace/app.js", newString: "minutes", oldString: "seconds" },
          metadata: {
            files: [{ file: "app.js", patch: "--- app.js\n+++ app.js\n@@ -1 +1 @@\n-seconds\n+minutes\n" }]
          },
          status: "completed"
        }),
        part("2-3", "question", {
          input: { questions: [{ question: "Which unit?" }] },
          metadata: { answers: [["Hours"]] },
          status: "completed"
        }),
        part("2-4", "write", { input: { content: "a\nb", filePath: "/workspace/b.js" }, status: "running" }),
        { error: { message: "Step interrupted", type: "aborted" }, id: "3", role: "assistant", time: 1 },
        { id: "4", outcome: "interrupted", role: "idle", time: 1 },
        { error: { message: "No credit", type: "provider" }, id: "5", role: "assistant", time: 1 },
        { id: "6", outcome: "succeeded", role: "idle", time: 1 }
      ])
    ),
    [
      { id: "1", kind: "message", role: "user", text: "Show minutes" },
      { id: "2-0", kind: "message", role: "agent", text: "First the files." },
      { action: "run", id: "2-1", kind: "step", output: "x", status: "FAILED", subject: "ls", tool: "shell" },
      {
        action: "edit",
        diff: "-seconds\n+minutes",
        id: "2-2",
        kind: "step",
        output: "Edited app.js",
        status: "DONE",
        subject: "app.js",
        tool: "edit"
      },
      { action: "ask", id: "2-3", kind: "step", output: "Hours", status: "DONE", subject: "Which unit?", tool: "question" },
      { action: "edit", diff: "+a\n+b", id: "2-4", kind: "step", status: "RUNNING", subject: "b.js", tool: "write" },
      { id: "4", kind: "notice", text: "You interrupted the agent." },
      { id: "5", kind: "notice", text: "No credit" }
    ]
  );
});

test("records with an unknown form do not break the conversation", () => {
  for (const read of [claudeEntries, codexEntries, openCodeEntries]) {
    assert.doesNotThrow(() =>
      read([null, 1, "x", [], {}, { content: [null, 5, { type: "tool_use" }], type: "assistant" }, { item: null }, { type: "tool" }])
    );
  }
});

test("long output keeps its beginning and its end", () => {
  const [entry] = claudeEntries([
    user("1", [{ content: `start${"x".repeat(9_000)}end`, tool_use_id: "t", type: "tool_result" }])
  ]);
  const output = entry?.kind === "result" ? (entry.output ?? "") : "";

  assert.ok(output.length < 4_100);
  assert.match(output, /^startx+\n…\nx+end$/);
});

test("hostile output does not take long", () => {
  const start = performance.now();

  for (const text of [
    "a".repeat(200_000),
    `${" ".repeat(200_000)}x`,
    `x${"\n".repeat(200_000)}x`,
    "-eyJ".repeat(50_000)
  ]) {
    outputFrom(text);
    sanitizeAgentOutput(text);
  }

  assert.ok(performance.now() - start < 2_000);
});

test("the reader runs in the container and removes credentials", async () => {
  const calls: string[][] = [];
  const reader = createAgentChatReader({
    async exec({ argv }) {
      calls.push(argv);

      return calls.length > 1
        ? { exitCode: 1, stderr: "broken", stdout: "" }
        : {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              cursor: "a:1",
              records: [user("1", `token ghp_${"a".repeat(36)}`)],
              reset: true,
              truncated: false
            })
          };
    }
  });
  const request = {
    codexHome: "/home/agent/codex",
    containerId: "container_1",
    conversation: "a",
    cursor: null,
    provider: "CLAUDE" as const
  };

  assert.deepEqual(await reader(request), {
    cursor: "a:1",
    entries: [{ at: time, id: "1", kind: "message", role: "user", text: "token [redacted]" }],
    reset: true,
    truncated: false
  });
  assert.deepEqual(JSON.parse(calls[0]?.at(-1) ?? ""), {
    codexHome: "/home/agent/codex",
    conversation: "a",
    cursor: null,
    provider: "CLAUDE"
  });
  await assert.rejects(reader(request), /broken/);
});

const createHome = async (context: TestContext) => {
  const home = await mkdtemp(path.join(tmpdir(), "sandpilot-chat-"));
  context.after(() => rm(home, { force: true, recursive: true }));

  return {
    home,
    read: (request: Record<string, unknown>) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          ["--no-warnings", "-e", chatScript, JSON.stringify({ cursor: null, ...request })],
          { encoding: "utf8", env: { ...process.env, HOME: home }, maxBuffer: 64 * 1024 * 1024 }
        )
      ) as { cursor: string | null; records: Array<Record<string, unknown>>; reset: boolean; truncated: boolean }
  };
};

test("the script follows the files of Claude Code, also after /clear", async (context) => {
  const { home, read } = await createHome(context);
  const project = path.join(home, ".claude/projects/-workspace");
  const line = (uuid: string, more = {}) =>
    `${JSON.stringify({ message: { content: uuid }, type: "user", uuid, ...more })}\n`;
  const request = { conversation: "first", provider: "CLAUDE" };

  assert.deepEqual(read(request), { cursor: null, records: [], reset: true, truncated: false });
  await mkdir(project, { recursive: true });
  await mkdir(path.join(home, ".claude/sandpilot"));
  await writeFile(
    path.join(project, "first.jsonl"),
    `${line("1")}${line("2", { isSidechain: true })}${line("3", { type: "mode" })}not json\n${line("ü")}{"type":"user","uu`
  );

  const start = read(request);
  assert.deepEqual([start.records.map(({ id }) => id), start.reset, start.truncated], [["1", "ü"], true, false]);

  // The last line was not complete yet, and nothing comes twice.
  await appendFile(path.join(project, "first.jsonl"), 'id":"5"}\n');
  const next = read({ ...request, cursor: start.cursor });
  assert.deepEqual([next.records.map(({ id }) => id), next.reset], [["5"], false]);
  const nothing = read({ ...request, cursor: next.cursor });
  assert.deepEqual([nothing.records, nothing.cursor], [[], next.cursor]);

  await writeFile(path.join(home, ".claude/sandpilot/first"), '{"session_id":"second"}');
  await writeFile(path.join(project, "second.jsonl"), line("6"));
  const cleared = read({ ...request, cursor: next.cursor });
  assert.deepEqual([cleared.records.map(({ id }) => id), cleared.reset], [["6"], true]);
});

test("the script starts with the newest part of a long conversation", async (context) => {
  const { home, read } = await createHome(context);
  const project = path.join(home, ".claude/projects/-workspace");
  const request = { conversation: "long", provider: "CLAUDE" };
  await mkdir(project, { recursive: true });
  await writeFile(
    path.join(project, "long.jsonl"),
    Array.from({ length: 1_000 }, (_, index) =>
      JSON.stringify({ message: { content: "x".repeat(30_000) }, type: "user", uuid: `${index}` })
    ).join("\n") + "\n"
  );

  const { cursor, records, reset, truncated } = read(request);
  assert.equal(records.at(-1)?.id, "999");
  assert.equal(records.length, Number(records.at(-1)?.id) - Number(records[0]?.id) + 1);
  assert.ok(records.length > 50 && records.length < 150, String(records.length));
  assert.equal(String(records[0]?.content).length, 20_001);
  assert.deepEqual([reset, truncated], [true, true]);

  // Everything that follows comes in parts, without a gap.
  const seen: unknown[] = [];
  let position = "long:0";

  for (let part = 0; part < 30 && position !== cursor; part += 1) {
    const more = read({ ...request, cursor: position });
    seen.push(...more.records.map(({ id }) => id));
    position = more.cursor ?? "";
  }

  assert.deepEqual(seen, Array.from({ length: 1_000 }, (_, index) => `${index}`));
});

test("the script goes on after a line that is too long, and reads only files", async (context) => {
  const { home, read } = await createHome(context);
  const project = path.join(home, ".claude/projects/-workspace");
  const line = (uuid: string, content = uuid) =>
    `${JSON.stringify({ message: { content }, type: "user", uuid })}\n`;
  const request = { conversation: "wide", provider: "CLAUDE" };
  await mkdir(project, { recursive: true });
  await writeFile(
    path.join(project, "wide.jsonl"),
    `${line("1")}${line("2", "x".repeat(17 * 1024 * 1024))}${line("3")}`
  );

  const first = read({ ...request, cursor: "wide:0" });
  assert.deepEqual(first.records.map(({ id }) => id), ["1"]);
  const next = read({ ...request, cursor: first.cursor });
  assert.deepEqual([next.records.map(({ id }) => id), next.reset], [["3"], false]);
  assert.deepEqual(read(request).records.map(({ id }) => id), ["3"]);

  const nothing = { cursor: null, records: [], reset: true, truncated: false };
  await mkdir(path.join(project, "folder.jsonl"));
  assert.deepEqual(read({ conversation: "folder", provider: "CLAUDE" }), nothing);
  await mkdir(path.join(home, "codex/sessions/rollout-1.jsonl"), { recursive: true });
  assert.deepEqual(read({ codexHome: path.join(home, "codex"), provider: "CODEX" }), nothing);
});

test("the script reads the newest conversation of Codex, without those of its helpers", async (context) => {
  const { home, read } = await createHome(context);
  const folder = path.join(home, "codex/sessions/2027/01/01");
  const request = { codexHome: path.join(home, "codex"), conversation: "x", provider: "CODEX" };
  const event = (payload: unknown, type = "event_msg") => `${JSON.stringify({ payload, type })}\n`;
  const store = async (name: string, source: unknown, changedAt: number) => {
    const file = path.join(folder, `rollout-${name}.jsonl`);
    await writeFile(
      file,
      event({ source }, "session_meta") +
        event({ item: { id: name, type: "AgentMessage" }, type: "item_completed" }) +
        event({ item: { type: "Reasoning" }, type: "item_completed" }) +
        event({ type: "token_count" })
    );
    await utimes(file, changedAt, changedAt);
  };

  assert.equal(read(request).cursor, null);
  await mkdir(folder, { recursive: true });
  await store("old", "cli", 1);
  await store("new", "cli", 2);
  await store("helper", { subagent: {} }, 3);
  const { cursor, records } = read(request);
  assert.deepEqual(records.map(({ item }) => (item as { id: string }).id), ["new"]);
  assert.match(cursor ?? "", /^rollout-new:\d+$/);
});

test("the script reads the database of OpenCode", async (context) => {
  const { home, read } = await createHome(context);
  const folder = path.join(home, ".local/share/opencode");
  const request = { conversation: "ses_1", provider: "OPENCODE" };

  assert.equal(read(request).cursor, null);
  await mkdir(folder, { recursive: true });
  const { DatabaseSync } = await import("node:sqlite");
  const database = new DatabaseSync(path.join(folder, "opencode.db"));
  database.exec(
    "create table session_message (id, session_id, type, seq, time_created, time_updated, data);" +
      "create table session_part (message_id, session_id, ordinal, type, time_created, time_updated, data)"
  );
  const message = (id: string, type: string, seq: number, at: number, data: unknown, session = "ses_1") =>
    database
      .prepare("insert into session_message values (?, ?, ?, ?, ?, ?, ?)")
      .run(id, session, type, seq, at, at, JSON.stringify(data));
  const part = (messageId: string, ordinal: number, at: number, data: unknown) =>
    database
      .prepare("insert into session_part values (?, 'ses_1', ?, 'x', ?, ?, ?)")
      .run(messageId, ordinal, at, at, JSON.stringify(data));
  message("a", "user", 1, 10, { text: "Hi" });
  part("a", 0, 10, { text: "Hi", type: "text" });
  message("b", "assistant", 2, 11, {});
  part("b", 1, 13, { name: "shell", state: { status: "running" }, type: "tool" });
  part("b", 0, 12, { text: "Hello", type: "text" });
  message("c", "user", 1, 99, { text: "Other" }, "ses_2");

  const start = read(request);
  assert.deepEqual(start.records.map(({ id }) => id), ["a", "b-0", "b-1"]);
  assert.equal(start.cursor, "ses_1:13");

  database.prepare("update session_part set time_updated = 20, data = ? where ordinal = 1").run(
    JSON.stringify({ name: "shell", state: { status: "completed" }, type: "tool" })
  );
  database.close();
  const next = read({ ...request, cursor: start.cursor });
  assert.deepEqual(next.records.map(({ id, state }) => [id, state]), [["b-1", { status: "completed" }]]);
  assert.equal(next.reset, false);
});
