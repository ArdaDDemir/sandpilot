import type { AgentChatEntry, AgentStepAction } from "@sandpilot/shared";

const maxMessageLength = 20_000;
const maxOutputStart = 1_000;
const maxOutputEnd = 3_000;
const maxSubjectLength = 2_000;
const maxDiffLines = 300;
const maxDiffLineLength = 400;

// eslint-disable-next-line no-control-regex
const ansiPattern = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g;
// eslint-disable-next-line no-control-regex
const controlPattern = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
const folderPattern = /^\/workspace\/(?:\.sandpilot\/worktrees\/[^/]+\/)?/;

// What agents record has no fixed form, so every value is checked before its use.
export const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export const asText = (value: unknown) => (typeof value === "string" ? value : "");

export const asTime = (value: unknown) => {
  const date = new Date(typeof value === "string" || typeof value === "number" ? value : NaN);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/** A progress bar writes its line again and again, and only the last one counts. */
const plain = (text: string) =>
  text
    .replace(ansiPattern, "")
    .replace(/\r+\n/g, "\n")
    // From the start of a line only, because this takes too long from every character.
    .replace(/^[^\n]*\r(?=[^\n])/gm, "")
    .replace(controlPattern, "");

const cut = (text: string, maxLength: number) =>
  text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;

export const outputFrom = (text: string) => {
  const output = plain(text).replace(/^\n+/, "").trimEnd();

  // Errors are usually at the end.
  return !output
    ? null
    : output.length > maxOutputStart + maxOutputEnd
      ? `${output.slice(0, maxOutputStart)}\n…\n${output.slice(-maxOutputEnd)}`
      : output;
};

/** The text of content that consists of several parts. */
export const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : asList(content)
        .map(asRecord)
        .map(({ text, type }) => (type === "image" ? "[Image]" : asText(text)))
        .filter(Boolean)
        .join("\n");

/** Paths as the Files tab shows them. */
export const relativePath = (path: string) => path.replace(folderPattern, "");

const limitDiff = (lines: string[]) => {
  const diff = lines.slice(0, maxDiffLines).map((line) => cut(plain(line), maxDiffLineLength));

  return diff.length === 0
    ? null
    : [...diff, ...(lines.length > maxDiffLines ? [" …"] : [])].join("\n");
};

const linesOf = (text: string, sign: string) =>
  text ? text.replace(/\n$/, "").split("\n").map((line) => `${sign}${line}`) : [];

/** What a tool is about to change. */
export const diffFromTexts = (changes: Array<{ after: string; before: string }>) =>
  limitDiff(
    changes.flatMap(({ after, before }, index) => [
      ...(index ? [" …"] : []),
      ...linesOf(before, "-"),
      ...linesOf(after, "+")
    ])
  );

/** Keeps only the lines of a patch, without the headers of files and hunks. */
export const diffFromPatches = (patches: Array<{ path?: string; patch: string }>) =>
  limitDiff(
    patches.flatMap(({ patch, path }) => {
      const lines = patch.split("\n");
      const firstHunk = lines.findIndex((line) => line.startsWith("@@"));

      return [
        ...(path ? [` ${path}`] : []),
        ...lines
          .slice(firstHunk + 1)
          .filter((line) => /^[-+ @]/.test(line))
          .map((line) => (line.startsWith("@@") ? " …" : line))
      ];
    })
  );

export const messageEntry = (
  id: string,
  at: string | null,
  role: "agent" | "user",
  text: string
): AgentChatEntry[] => {
  const message = cut(plain(text).trim(), maxMessageLength);

  return message ? [{ at, id, kind: "message", role, text: message }] : [];
};

export const noticeEntry = (id: string, at: string | null, text: string): AgentChatEntry[] => {
  const notice = outputFrom(text);

  return notice ? [{ at, id, kind: "notice", text: notice }] : [];
};

export const interruptedText = "You interrupted the agent.";

const actions: Record<string, AgentStepAction> = {
  agent: "delegate",
  apply_patch: "edit",
  askuserquestion: "ask",
  bash: "run",
  edit: "edit",
  exitplanmode: "plan",
  glob: "search",
  grep: "search",
  list: "read",
  ls: "read",
  multiedit: "edit",
  notebookedit: "edit",
  question: "ask",
  read: "read",
  shell: "run",
  subagent: "delegate",
  task: "delegate",
  taskcreate: "plan",
  taskupdate: "plan",
  todowrite: "plan",
  webfetch: "web",
  websearch: "web",
  write: "edit"
};

const firstText = (input: Record<string, unknown>, keys: string[]) =>
  keys.map((key) => asText(input[key]).trim()).find(Boolean) ?? "";

const subjectOf = (action: AgentStepAction, input: Record<string, unknown>) => {
  const path = relativePath(
    firstText(input, ["file_path", "filePath", "notebook_path", "path"])
  );

  switch (action) {
    case "run":
      return firstText(input, ["command"]);
    case "read":
    case "edit":
      return path;
    case "search":
      return [firstText(input, ["pattern", "query"]), path && `in ${path}`]
        .filter(Boolean)
        .join(" ");
    case "web":
      return firstText(input, ["url", "query"]);
    case "delegate":
      return firstText(input, ["description", "prompt"]);
    case "ask":
      return asList(input.questions)
        .map((question) => asText(asRecord(question).question))
        .join("\n");
    case "plan":
      return (
        firstText(input, ["subject"]) ||
        (input.taskId ? `Task ${String(input.taskId)}: ${asText(input.status)}` : "") ||
        asList(input.todos)
          .map(asRecord)
          .map(({ content, status }) => `${status === "completed" ? "✓" : "○"} ${asText(content)}`)
          .join("\n")
      );
    default:
      return asText(Object.values(input).find((value) => typeof value === "string"));
  }
};

/** Describes the use of a tool. Claude Code and OpenCode have similar ones. */
export const describeTool = (tool: string, toolInput: unknown) => {
  const input = asRecord(toolInput);
  const action = actions[tool.toLowerCase()] ?? "other";
  const edits = [
    ...asList(input.edits).map(asRecord),
    ...("content" in input ? [{ new_string: input.content }] : [input])
  ].map((edit: Record<string, unknown>) => ({
    after: firstText(edit, ["new_string", "newString", "new_source"]),
    before: firstText(edit, ["old_string", "oldString"])
  }));

  return {
    action,
    diff:
      action === "edit"
        ? diffFromTexts(edits.filter(({ after, before }) => after || before))
        : null,
    subject: cut(plain(subjectOf(action, input)).trim(), maxSubjectLength),
    // "mcp__github__list_issues" is the tool "list_issues" of the server "github".
    tool: tool.replace(/^mcp__(.+?)__/, "$1: ")
  };
};
