import type { AgentChatEntry } from "@sandpilot/shared";
import {
  asList,
  asRecord,
  asText,
  asTime,
  describeTool,
  diffFromPatches,
  interruptedText,
  messageEntry,
  noticeEntry,
  outputFrom,
  textOf
} from "./chat-format.js";

const valueOf = (text: string, tag: string) =>
  new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1]?.trim() ?? "";

/** Claude Code stores commands and events between the messages of the user. */
const entriesFromUserText = (id: string, at: string | null, original: string) => {
  const text = original.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  const command = valueOf(text, "command-name");

  if (command) {
    return messageEntry(id, at, "user", `${command} ${valueOf(text, "command-args")}`);
  }

  if (text.startsWith("<bash-input>")) {
    return messageEntry(id, at, "user", `! ${valueOf(text, "bash-input")}`);
  }

  if (/^<(?:local-command|bash)-std(?:err|out)>/.test(text)) {
    return noticeEntry(
      id,
      at,
      ["local-command-stdout", "local-command-stderr", "bash-stdout", "bash-stderr"]
        .map((tag) => valueOf(text, tag))
        .filter(Boolean)
        .join("\n")
    );
  }

  if (text.startsWith("<task-notification>")) {
    return noticeEntry(id, at, valueOf(text, "summary") || "A task in the background ended.");
  }

  return text.startsWith("[Request interrupted by user")
    ? noticeEntry(id, at, interruptedText)
    : messageEntry(id, at, "user", text);
};

const resultEntry = (
  block: Record<string, unknown>,
  toolResult: Record<string, unknown>
): AgentChatEntry => {
  const output = textOf(block.content);
  const answers = Object.entries(asRecord(toolResult.answers));
  // Claude Code explains a refusal to the model here, and not to the user.
  const refusal = output.startsWith("The user doesn't want to")
    ? output.includes("stopped while running")
      ? "Stopped."
      : "You refused this."
    : null;

  return {
    diff: diffFromPatches(
      asList(toolResult.patch).map((hunk) => ({
        patch: `@@\n${asList(asRecord(hunk).lines).map(asText).join("\n")}`
      }))
    ),
    id: asText(block.tool_use_id),
    kind: "result",
    output:
      refusal ??
      outputFrom(
        answers.length > 0
          ? answers.map(([question, answer]) => `${question} ${asText(answer)}`).join("\n")
          : output
      ),
    status: block.is_error === true || refusal ? "FAILED" : "DONE"
  };
};

const entriesFromBlock = (
  id: string,
  at: string | null,
  record: Record<string, unknown>,
  block: Record<string, unknown>
): AgentChatEntry[] => {
  if (block.type === "tool_use") {
    const { input, name } = block;

    return [
      // A plan is written for the user, and the tool only shows it.
      ...messageEntry(`${id}-plan`, at, "agent", name === "ExitPlanMode" ? asText(asRecord(input).plan) : ""),
      {
        ...describeTool(asText(name), input),
        at,
        id: asText(block.id),
        kind: "step",
        output: null,
        status: "RUNNING"
      }
    ];
  }

  if (block.type === "tool_result") {
    return [resultEntry(block, asRecord(record.toolResult))];
  }

  const text = textOf([block]);

  if (record.type === "user") {
    return entriesFromUserText(id, at, text);
  }

  return record.error === true
    ? noticeEntry(id, at, text)
    : messageEntry(id, at, "agent", text === "No response requested." ? "" : text);
};

export const claudeEntries = (records: unknown[]): AgentChatEntry[] =>
  records.map(asRecord).flatMap((record) => {
    const at = asTime(record.time);
    const id = asText(record.id);

    if (record.subtype === "compact_boundary") {
      return noticeEntry(id, at, "Claude Code summarized the conversation so far.");
    }

    if (record.type === "system") {
      return record.subtype === "local_command"
        ? entriesFromUserText(id, at, asText(record.content))
        : [];
    }

    const blocks =
      typeof record.content === "string"
        ? [{ text: record.content, type: "text" }]
        : asList(record.content).map(asRecord);

    return blocks.flatMap((block, index) =>
      entriesFromBlock(index ? `${id}-${index}` : id, at, record, block)
    );
  });
