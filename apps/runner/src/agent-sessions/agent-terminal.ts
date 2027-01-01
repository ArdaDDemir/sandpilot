import xterm, { type IBufferLine } from "@xterm/headless";
import type { AgentScreen } from "./agent-menu.js";

// Wide enough for the questions of every agent. A browser that shows the terminal resizes it.
export const defaultTerminalSize = { cols: 120, rows: 40 };

const escapeCharacter = "\\u001b";

// Requests for the cursor position, the features and the state of a terminal.
const terminalQueryPattern = new RegExp(
  [
    `${escapeCharacter}\\[(?:[>=]?0?c|\\??[56]n|\\?996n|\\??\\d+(?:;\\d+)*\\$p|>0?q|\\?u|1[468]t)`,
    `${escapeCharacter}P[+$]q[^${escapeCharacter}]*${escapeCharacter}\\\\`
  ].join("|"),
  "g"
);

/**
 * The runner answers these requests, also while no browser is connected. Otherwise every
 * connected browser would answer as well, and again whenever it gets the output once more.
 */
export const removeTerminalQueries = (data: string) => data.replace(terminalQueryPattern, "");

// Terminals call this colour "bright black". Their themes show it as grey.
const weakColor = 8;

const weakEndOf = (line: IBufferLine | undefined) => {
  let position = 0;
  let start = -1;

  for (let column = 0; line && column < line.length; column += 1) {
    const cell = line.getCell(column);
    // The second half of a wide character is a cell without text.
    const characters = cell?.getWidth() ? cell.getChars() || " " : "";

    if (cell && characters.trim()) {
      const isWeak =
        Boolean(cell.isDim()) || (cell.isFgPalette() && cell.getFgColor() === weakColor);
      start = !isWeak ? -1 : start < 0 ? position : start;
    }

    position += characters.length;
  }

  return start;
};

export type AgentTerminal = ReturnType<typeof createAgentTerminal>;

/** Keeps the screen of an agent, so that its state does not depend on a browser. */
export const createAgentTerminal = (onReply: (data: string) => void) => {
  const terminal = new xterm.Terminal({
    ...defaultTerminalSize,
    allowProposedApi: true,
    scrollback: 0
  });
  let lastOutputAt = Date.now();

  terminal.onData(onReply);

  return {
    /** True when pasted text can have line breaks. */
    acceptsPaste: () => terminal.modes.bracketedPasteMode,
    quietForMs: () => Date.now() - lastOutputAt,
    /** Waits until everything that was written is on the screen. */
    async read(): Promise<AgentScreen> {
      await new Promise<void>((resolve) => terminal.write("", resolve));

      const { active } = terminal.buffer;
      const lineAt = (line: number) => active.getLine(active.baseY + line);

      return {
        backgroundAt: (line, column) => lineAt(line)?.getCell(column)?.getBgColor() ?? -1,
        columns: terminal.cols,
        lines: Array.from(
          { length: terminal.rows },
          (_, line) => lineAt(line)?.translateToString(true) ?? ""
        ),
        weakEndAt: (line) => weakEndOf(lineAt(line))
      };
    },
    resize: (cols: number, rows: number) => terminal.resize(cols, rows),
    write(data: string) {
      lastOutputAt = Date.now();
      terminal.write(data);
    }
  };
};
