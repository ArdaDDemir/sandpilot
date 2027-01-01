const escapeCharacter = String.fromCharCode(27);

// Text from a diff could otherwise end the paste early and press keys in the agent.
const isPrintable = (character: string) => {
  const code = character.charCodeAt(0);

  return character === "\n" || character === "\t" || (code > 31 && (code < 127 || code > 159));
};

/**
 * Agents treat pasted text as one prompt, whatever line breaks it has. Without that
 * mode, a line feed adds a line and only a carriage return submits.
 */
export const promptInputFor = (text: string, bracketedPaste: boolean) => {
  const prompt = Array.from(text.replace(/\r\n?/g, "\n")).filter(isPrintable).join("");

  return bracketedPaste && prompt.includes("\n")
    ? `${escapeCharacter}[200~${prompt}${escapeCharacter}[201~`
    : prompt;
};

/** Keys that agents ask for and that phone keyboards do not have. */
export const terminalKeys = [
  { data: `${escapeCharacter}`, label: "Esc", name: "Escape" },
  { data: "\t", label: "Tab", name: "Tab" },
  { data: `${escapeCharacter}[Z`, label: "Shift+Tab", name: "Shift and Tab" },
  { data: `${escapeCharacter}[A`, label: "↑", name: "Up" },
  { data: `${escapeCharacter}[B`, label: "↓", name: "Down" },
  { data: "\r", label: "Enter", name: "Enter" },
  { data: "\u0003", label: "Ctrl+C", name: "Control and C" }
];
