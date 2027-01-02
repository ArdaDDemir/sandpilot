import type { AgentChatEntry } from "@sandpilot/shared";
import {
  asList,
  asRecord,
  asText,
  asTime,
  describeTool,
  diffFromPatches,
  diffFromTexts,
  interruptedText,
  messageEntry,
  noticeEntry,
  outputFrom,
  relativePath,
  textOf
} from "./chat-format.js";

/** An error of the model provider is JSON in a string. */
const errorMessageFrom = (message: string): string => {
  try {
    const answer = asRecord(JSON.parse(message));

    return asText(asRecord(answer.error).message) || asText(answer.message) || message;
  } catch {
    return message;
  }
};

const diffFromChanges = (changes: Array<[string, Record<string, unknown>]>) => {
  const showPath = changes.length > 1;

  return changes
    .map(([file, change]) => {
      const path = showPath ? relativePath(file) : undefined;

      if (typeof change.unified_diff === "string") {
        return diffFromPatches([{ patch: change.unified_diff, path }]);
      }

      const content = asText(change.content);
      const lines = diffFromTexts([
        change.type === "delete"
          ? { after: "", before: content }
          : { after: content, before: "" }
      ]);

      return [path && ` ${path}`, lines].filter(Boolean).join("\n") || null;
    })
    .filter(Boolean)
    .join("\n") || null;
};

const entriesFromItem = (item: Record<string, unknown>, at: string | null): AgentChatEntry[] => {
  const id = asText(item.id);
  const type = asText(item.type);

  switch (type) {
    case "UserMessage":
      return messageEntry(id, at, "user", textOf(item.content));
    case "AgentMessage":
      return messageEntry(id, at, "agent", textOf(item.content));
    case "Plan":
      return messageEntry(id, at, "agent", asText(item.text));
    case "ContextCompaction":
      return noticeEntry(id, at, "Codex summarized the conversation so far.");
    case "CommandExecution": {
      const command = asList(item.command).map(asText);

      return [
        {
          action: "run",
          at,
          diff: null,
          id,
          kind: "step",
          output: outputFrom(asText(item.aggregated_output)),
          status: item.exit_code === 0 ? "DONE" : "FAILED",
          // Commands run through a shell: bash -lc "…".
          subject: command.length === 3 ? command[2]! : command.join(" "),
          tool: "shell"
        }
      ];
    }
    case "FileChange": {
      const changes = Object.entries(asRecord(item.changes)).map(
        ([file, change]): [string, Record<string, unknown>] => [file, asRecord(change)]
      );

      return [
        {
          action: "edit",
          at,
          diff: diffFromChanges(changes),
          id,
          kind: "step",
          output: item.status === "completed" ? null : outputFrom(asText(item.stderr)),
          status: item.status === "completed" ? "DONE" : "FAILED",
          subject: changes.map(([file]) => relativePath(file)).join(", "),
          tool: "apply_patch"
        }
      ];
    }
    default: {
      const tool = [asText(item.server), asText(item.tool) || type].filter(Boolean).join(": ");

      return id
        ? [
            {
              ...describeTool(type, { ...asRecord(item.arguments), ...item, id: "", type: "" }),
              at,
              id,
              kind: "step",
              output: outputFrom(textOf(asRecord(item.result).content)),
              status: item.status === "failed" ? "FAILED" : "DONE",
              tool
            }
          ]
        : [];
    }
  }
};

export const codexEntries = (records: unknown[]): AgentChatEntry[] =>
  records.map(asRecord).flatMap((record) => {
    const at = asTime(record.time);
    const id = `${asText(record.turn_id)}-end`;

    if (record.type === "turn_aborted") {
      return noticeEntry(
        id,
        at,
        record.reason === "interrupted" ? interruptedText : "Codex stopped this turn."
      );
    }

    return record.type === "task_complete"
      ? noticeEntry(id, at, errorMessageFrom(asText(asRecord(record.error).message)))
      : entriesFromItem(asRecord(record.item), at);
  });
