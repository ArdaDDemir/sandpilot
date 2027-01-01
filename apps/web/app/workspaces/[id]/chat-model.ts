import type { AgentChatEntry, AgentChatResponse, AgentStepAction } from "@sandpilot/shared";

export type ChatItem = Exclude<AgentChatEntry, { kind: "result" }>;
export type ChatStep = Extract<ChatItem, { kind: "step" }>;
export type ChatBlock = { id: string; kind: "steps"; steps: ChatStep[] } | Exclude<ChatItem, ChatStep>;

/** Adds what is new. A result completes its step, and a known id replaces what was there. */
export const mergeChat = (
  current: ChatItem[],
  { entries, reset }: Pick<AgentChatResponse, "entries" | "reset">
): ChatItem[] => {
  if (entries.length === 0 && !reset) {
    return current;
  }

  const items = reset ? [] : [...current];
  const positions = new Map(items.map(({ id }, index) => [id, index]));

  for (const entry of entries) {
    const position = positions.get(entry.id);
    const known = position === undefined ? undefined : items[position];

    if (entry.kind === "result") {
      if (position !== undefined && known?.kind === "step") {
        items[position] = {
          ...known,
          diff: entry.diff ?? known.diff,
          output: entry.output ?? known.output,
          status: entry.status
        };
      }

      continue;
    }

    if (position !== undefined) {
      items[position] = entry;
      continue;
    }

    const last = items.at(-1);

    if (entry.kind !== "notice" || last?.kind !== "notice" || last.text !== entry.text) {
      positions.set(entry.id, items.length);
      items.push(entry);
    }
  }

  return items;
};

/** Puts the steps between two messages together. */
export const chatBlocksFrom = (items: ChatItem[]) => {
  const blocks: ChatBlock[] = [];

  for (const item of items) {
    const last = blocks.at(-1);

    if (item.kind !== "step") {
      blocks.push(item);
    } else if (last?.kind === "steps") {
      last.steps.push(item);
    } else {
      blocks.push({ id: `steps-${item.id}`, kind: "steps", steps: [item] });
    }
  }

  return blocks;
};

const verbs: Record<AgentStepAction, [task: string, now: string, done: string]> = {
  ask: ["Ask", "Asking", "Asked"],
  delegate: ["Delegate", "Delegating", "Delegated"],
  edit: ["Edit", "Editing", "Edited"],
  other: ["Use", "Using", "Used"],
  plan: ["Plan", "Planning", "Planned"],
  read: ["Read", "Reading", "Read"],
  run: ["Run", "Running", "Ran"],
  search: ["Search", "Searching", "Searched"],
  web: ["Open", "Opening", "Opened"]
};

const longMessageLength = 900;
const longMessageLines = 14;

/** A long message is shortened at first, so that it does not push the answers away. */
export const isLongMessage = (text: string) =>
  text.length > longMessageLength || text.split("\n").length > longMessageLines;

export type StepState = "done" | "failed" | "running" | "stopped";

/** An agent that no longer works does not finish a step that it began. */
export const stepStateOf = ({ status }: ChatStep, isBusy: boolean): StepState =>
  status === "DONE" ? "done" : status === "FAILED" ? "failed" : isBusy ? "running" : "stopped";

/** A step that did not work is named as a task, because nothing was edited or read. */
export const stepVerbOf = ({ action }: ChatStep, state: StepState) =>
  verbs[action][state === "running" ? 1 : state === "done" ? 2 : 0];

export const changedLinesOf = ({ diff, status }: ChatStep) => {
  const lines = status === "FAILED" ? [] : (diff?.split("\n") ?? []);
  const added = lines.filter((line) => line.startsWith("+")).length;
  const removed = lines.filter((line) => line.startsWith("-")).length;

  return added + removed > 0 ? { added, removed } : null;
};

export type SentPrompt = {
  /** The last message of the user before this one. */
  after: string | null;
  sentAt: number;
  text: string;
};

export const lastUserMessageIn = (items: ChatItem[]) =>
  items.filter((item) => item.kind === "message" && item.role === "user").at(-1)?.id ?? null;

/** Compares ids, because /clear starts another conversation with fewer messages. */
export const isRecorded = ({ after }: SentPrompt, items: ChatItem[]) => {
  const last = lastUserMessageIn(items);

  return last !== null && last !== after;
};

const recordingMs = 6_000;

/**
 * A sent prompt is shown until the agent has recorded it. That can take a while when the
 * agent is busy, but not when it waits for the next prompt.
 */
export const isSending = (
  prompt: SentPrompt,
  items: ChatItem[],
  isBusy: boolean,
  now: number
) => !isRecorded(prompt, items) && (isBusy || now - prompt.sentAt < recordingMs);
