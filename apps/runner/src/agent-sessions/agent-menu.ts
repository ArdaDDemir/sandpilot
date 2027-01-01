import type { AgentQuestion } from "@sandpilot/shared";

export type AgentScreen = {
  /** The background colour of a cell. Some agents mark the chosen answer only with it. */
  backgroundAt: (line: number, column: number) => number;
  columns: number;
  lines: string[];
  /** Where the end of a line has a weaker colour, or -1. OpenCode explains an answer there. */
  weakEndAt: (line: number) => number;
};

type AgentMenuOption = AgentQuestion["options"][number] & {
  /** Chooses the option at once. Null when arrow keys have to move to it first. */
  key: string | null;
};

/** A question on the screen, and how to answer it with the keyboard. */
export type AgentMenu = {
  complete: boolean;
  details: string;
  kind: "keys" | "list" | "row";
  /** True when only the terminal can do what this page is for. */
  needsTerminal?: boolean;
  options: AgentMenuOption[];
  /** The position of the marked option. */
  selected: number | null;
};

const escapeCharacter = String.fromCharCode(27);

// Agents end a question with a line that names the keys for it.
const hintPattern =
  /\b(?:enter|esc)\s+(?:to\s+)?(?:amend|back|cancel|choose|close|command center|confirm|continue|dismiss|exit|go back|reject|save|select|submit)\b/i;
// Claude Code says "enter to save", and has no page that takes only text.
const textHintPattern = /\benter\s+save\b/i;
const buttonHintPattern = /\benter\s+(?:to\s+)?(confirm|continue|submit)\b/i;
const closeHintPattern = /\besc\s+(?:to\s+)?(?:back|cancel|close|dismiss|exit|go back)\b/i;
const nextHintPattern = /\btab\s+(?:to\s+)?next\b/i;
const interruptPattern = /\besc\s+(?:to\s+)?interrupt\b/i;
// Codex keeps a prompt until it has started.
const startingPattern = /^\s*Waiting for startup\b/;
const inputPattern = /^\s*[❯›](?:\s|$)/u;
const barInputPattern = /^\s*┃(?:\s|$)/u;
const numberedPattern = /^(\s*)([❯›▶]\s+)?(\d)[.)]\s+(\S.*)$/u;
const listPattern = /^(\s*)([❯›▶]\s+)?(?:[✔✓]\s+)?(\S.*)$/u;
const buttonPattern = /^(\s*([❯›▶]\s+)?)(\S.*)$/u;
const checkboxPattern = /^\[(.)\]\s+(\S.*)$/u;
const ruleCharacters = /^\s*[─━═╌╍┄┅]{10,}\s*$/u;
const rulePattern = /[─━═╌╍┄┅]{10,}/u;
// What comes before a question: a rule, a message, or the picture on a start page.
const messagePattern = /^[•◦●›❯✔✘✻■⚠]\s|^\s*(?:Tip: |Worked for )/u;
const picturePattern = /[░▒▓█▄▀]{3,}|\.{10,}/u;
const titlePattern = /^\s*[△◆]\s+/u;
// These pages of Claude Code name no keys, and their address does not fit into one line.
const signInPattern = /^\s*(?:Select login method:\n\s*(?:❯\s*)?1\. |Paste code here if prompted\n\s*>)/mu;
const ownAnswerPattern = /^type (?:something|your own)\b/i;
const keyHintPattern = /\s+\((?:[a-z]|esc|enter|tab|shift\+tab)\)$/i;

const indentOf = (line: string) => line.length - line.trimStart().length;

/** Working agents show how to interrupt them near the end of the screen. */
export const isAgentWorking = ({ lines }: Pick<AgentScreen, "lines">) =>
  lines
    .filter((line) => line.trim())
    .slice(-12)
    .some((line) => interruptPattern.test(line) || startingPattern.test(line));

/** The line in which an agent shows what is typed. Sent messages have no rule above them. */
export const inputLineOf = ({ lines }: Pick<AgentScreen, "lines">) =>
  lines.findLast(
    (line, index) =>
      barInputPattern.test(line) ||
      (inputPattern.test(line) && rulePattern.test(lines[index - 1] ?? ""))
  ) ?? null;

const withoutIndent = (lines: string[]) => {
  const indent = Math.min(...lines.filter((line) => line.trim()).map(indentOf));

  return Number.isFinite(indent) ? lines.map((line) => line.slice(indent)) : lines;
};

const detailsAbove = (lines: string[], end: number) => {
  let start = 0;
  let complete = !lines[0]?.trim();
  let title: string[] = [];

  for (let index = end - 1; index >= 0; index -= 1) {
    const line = lines[index] ?? "";
    const hasTitle = titlePattern.test(line);

    if (
      hasTitle ||
      /^─{20,}$/u.test(line) ||
      messagePattern.test(line) ||
      picturePattern.test(line)
    ) {
      start = index + 1;
      complete = true;
      title = hasTitle ? [line.replace(titlePattern, "")] : [];
      break;
    }
  }

  const text = lines
    .slice(start, end)
    .filter((line) => !ruleCharacters.test(line))
    .map((line) => line.replace(/^\s*│ ?/u, ""));

  return {
    complete,
    details: [...title, ...withoutIndent(text)]
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  };
};

const optionFrom = (text: string, key: string | null, weakEnd = -1): AgentMenuOption => {
  const answer = text.trimEnd().replace(keyHintPattern, "");
  // A description has a weaker colour or a column of its own.
  const columnEnd = answer.search(/\s{2,}/);
  const labelEnd = weakEnd > 0 ? weakEnd : columnEnd > 0 ? columnEnd : answer.length;
  const description = answer.slice(labelEnd).trim();
  const [, mark, rest] = checkboxPattern.exec(answer.slice(0, labelEnd)) ?? [];
  const label = (rest ?? answer.slice(0, labelEnd)).trim();

  return {
    key,
    label,
    ...(description ? { description } : {}),
    ...(mark === undefined ? {} : { checked: mark !== " " }),
    ...(ownAnswerPattern.test(label) ? { text: true } : {})
  };
};

const findNumbered = (
  lines: string[],
  hint: number,
  { columns, weakEndAt }: Pick<AgentScreen, "columns" | "weakEndAt">
): AgentMenu | null => {
  const first = lines
    .slice(0, hint)
    .findLastIndex((line) => numberedPattern.exec(line)?.[3] === "1");
  const options: AgentMenuOption[] = [];
  let labelColumn = 0;
  let marked: AgentMenuOption | undefined;

  for (let index = first; index >= 0 && index < hint; index += 1) {
    const line = lines[index] ?? "";
    const [, , marker, digit, text = ""] = numberedPattern.exec(line) ?? [];
    const [, indent = "", buttonMarker, button = ""] = buttonPattern.exec(line) ?? [];
    const option = options.at(-1);

    if (digit && Number(digit) === options.length + 1) {
      labelColumn = line.length - text.length;
      const next = optionFrom(text, digit, weakEndAt(index) - labelColumn);
      marked = marker ? next : marked;
      options.push(next);
    } else if (option?.checked !== undefined && indent.length === labelColumn) {
      // Below checkboxes, there is a button. Tab goes to the next page or marks it.
      const next = { key: buttonMarker ? "\r" : "\t", label: button.trim() };
      marked = buttonMarker ? next : marked;
      options.push(next);
      break;
    } else if (!option || !line.trim() || indentOf(line) < labelColumn) {
      break;
    } else {
      const more = line.trim();
      const before = lines[index - 1] ?? "";
      // The line before had no room for the next word, so the label goes on here.
      const isWrapped =
        !option.description &&
        before.length + 1 + (more.split(" ")[0]?.length ?? 0) > columns - 6;

      if (isWrapped) {
        option.label = `${option.label} ${more}`.replace(keyHintPattern, "");
      } else {
        option.description = [option.description, more].filter(Boolean).join(" ");
      }
    }
  }

  const keys = lines[hint] ?? "";

  // OpenCode only names the key for the next page.
  if (options.some(({ checked }) => checked !== undefined) && nextHintPattern.test(keys)) {
    options.push({ key: "\t", label: "Next" });
  }

  // Own words next to checkboxes need more than one key. The terminal takes them.
  const shown = options.filter(({ checked, text }) => checked === undefined || !text);
  const selected = marked ? shown.indexOf(marked) : -1;

  // A numbered list in a text has neither a marker nor arrow keys.
  return options.length > 1 && (marked || /↑/u.test(keys))
    ? {
        ...detailsAbove(lines, first),
        kind: "keys",
        options: shown,
        selected: selected < 0 ? null : selected
      }
    : null;
};

const findList = (lines: string[], hint: number): AgentMenu | null => {
  const marked = lines
    .slice(0, hint)
    .findLastIndex((line) => Boolean(listPattern.exec(line)?.[2]));

  if (marked < 0) {
    return null;
  }

  const labelAt = (index: number) => listPattern.exec(lines[index] ?? "")?.[3] ?? "";
  const columnAt = (index: number) => (lines[index] ?? "").length - labelAt(index).length;
  const belongs = (index: number) =>
    Boolean(labelAt(index)) && columnAt(index) === columnAt(marked);
  let first = marked;
  let last = marked;

  while (first > 0 && belongs(first - 1)) {
    first -= 1;
  }

  while (last + 1 < hint && belongs(last + 1)) {
    last += 1;
  }

  return last > first
    ? {
        ...detailsAbove(lines, first),
        kind: "list",
        options: Array.from({ length: last - first + 1 }, (_, index) =>
          optionFrom(labelAt(first + index), null)
        ),
        selected: marked - first
      }
    : null;
};

/** Answers side by side, with the keys at the end of the same line. */
const findRow = (
  lines: string[],
  hint: number,
  backgroundAt: AgentScreen["backgroundAt"]
): AgentMenu | null => {
  const [answers = "", keys] = (lines[hint] ?? "").split("⇆");
  const labels = Array.from(answers.matchAll(/\S+(?: \S+)*/gu));

  if (keys === undefined || labels.length < 2) {
    return null;
  }

  const colors = labels.map(({ index }) => backgroundAt(hint, index));
  const marked = colors.flatMap((color, index) =>
    colors.filter((other) => other === color).length === 1 ? [index] : []
  );

  return {
    ...detailsAbove(lines, hint),
    kind: "row",
    options: labels.map(([label]) => optionFrom(label, null)),
    // Of two answers, each has a colour of its own, and it is not known which one is marked.
    selected: marked.length === 1 ? marked[0]! : null
  };
};

/**
 * Finds a question that the agent asks in its terminal. Returns null while it works or
 * waits for the next task.
 */
export const findAgentMenu = (screen: AgentScreen): AgentMenu | null => {
  // OpenCode draws a scroll bar at the right edge.
  const lines = screen.lines.map((line) => line.replace(/\s*█?\s*$/u, ""));
  const hint = lines.findLastIndex((line) => line.trim());
  const keys = lines[hint] ?? "";

  if (signInPattern.test(lines.filter((line) => line.trim()).slice(-6).join("\n"))) {
    return {
      complete: true,
      details: "Claude Code asks you to sign in.",
      kind: "keys",
      needsTerminal: true,
      options: [],
      selected: null
    };
  }

  if (!hintPattern.test(keys) || startingPattern.test(keys)) {
    return null;
  }

  const page = { ...detailsAbove(lines, hint), kind: "keys" as const, selected: null };

  if (textHintPattern.test(keys)) {
    return { ...page, options: [{ key: "", label: "Your answer", text: true }] };
  }

  const menu =
    findRow(lines, hint, screen.backgroundAt) ??
    findNumbered(lines, hint, screen) ??
    findList(lines, hint);

  if (menu) {
    return menu;
  }

  const [, button] = buttonHintPattern.exec(keys) ?? [];

  return button
    ? {
        ...page,
        options: [{ key: "\r", label: /submit/i.test(button) ? "Submit" : "Continue" }]
      }
    : {
        ...page,
        needsTerminal: true,
        options: closeHintPattern.test(keys) ? [{ key: escapeCharacter, label: "Close" }] : []
      };
};
