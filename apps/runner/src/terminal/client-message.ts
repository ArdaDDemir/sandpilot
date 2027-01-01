import type { TerminalClientMessage } from "@sandpilot/shared";

const maxTerminalSize = 1000;

const isTerminalSize = (value: unknown): value is number =>
  Number.isInteger(value) &&
  (value as number) > 0 &&
  (value as number) <= maxTerminalSize;

/** Returns null for anything that is not a well-formed client message. */
export const parseTerminalClientMessage = (
  raw: string
): TerminalClientMessage | null => {
  let message: Record<string, unknown> | null;

  try {
    message = JSON.parse(raw) as Record<string, unknown> | null;
  } catch {
    return null;
  }

  if (message?.type === "input" && typeof message.data === "string") {
    return { data: message.data, type: "input" };
  }

  if (
    message?.type === "resize" &&
    isTerminalSize(message.cols) &&
    isTerminalSize(message.rows)
  ) {
    return { cols: message.cols, rows: message.rows, type: "resize" };
  }

  return null;
};
