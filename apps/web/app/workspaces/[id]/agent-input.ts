const escapeCharacter = String.fromCharCode(27);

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
