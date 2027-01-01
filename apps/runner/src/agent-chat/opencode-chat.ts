import type { AgentChatEntry, AgentStepStatus } from "@sandpilot/shared";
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

const statusOf = (state: Record<string, unknown>): AgentStepStatus => {
  if (state.status === "error") {
    return "FAILED";
  }

  if (state.status !== "completed") {
    return "RUNNING";
  }

  const { exit } = asRecord(state.metadata);

  return typeof exit === "number" && exit !== 0 ? "FAILED" : "DONE";
};

const stepFrom = (record: Record<string, unknown>, id: string, at: string | null) => {
  const state = asRecord(record.state);
  const metadata = asRecord(state.metadata);
  const files = asList(metadata.files).map(asRecord);
  const step = describeTool(asText(record.name), state.input);
  const answers = asList(metadata.answers).map((answer) => asList(answer).map(asText).join(", "));

  return {
    ...step,
    at,
    diff:
      files.length > 0
        ? diffFromPatches(
            files.map(({ file, patch }) => ({
              patch: asText(patch),
              path: files.length > 1 ? asText(file) : undefined
            }))
          )
        : step.diff,
    id,
    kind: "step" as const,
    output: outputFrom(
      step.action === "ask" && answers.length > 0
        ? answers.join("\n")
        : asText(asRecord(state.error).message) || textOf(state.content)
    ),
    status: statusOf(state)
  };
};

export const openCodeEntries = (records: unknown[]): AgentChatEntry[] =>
  records.map(asRecord).flatMap((record): AgentChatEntry[] => {
    const at = asTime(record.time);
    const id = asText(record.id);
    const error = asRecord(record.error);

    if (record.type === "tool") {
      return [stepFrom(record, id, at)];
    }

    if (record.type === "text") {
      return messageEntry(id, at, "agent", asText(record.text));
    }

    if (record.role === "user") {
      return messageEntry(id, at, "user", asText(record.text));
    }

    if (record.outcome === "interrupted") {
      return noticeEntry(id, at, interruptedText);
    }

    // An interruption is an error of the last step as well.
    return error.type === "aborted" ? [] : noticeEntry(id, at, asText(error.message));
  });
