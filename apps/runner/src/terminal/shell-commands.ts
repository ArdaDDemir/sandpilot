const terminalDir = "/tmp/.sandpilot-terminals";

/** Records the PID of the shell, then becomes the shell. */
export const createShellCommand = (command: string[]) => [
  "sh",
  "-c",
  `mkdir -p ${terminalDir} && echo $$ > "${terminalDir}/$SANDPILOT_TERMINAL_ID"; exec "$@"`,
  "sandpilot-terminal",
  ...command
];

/**
 * Docker keeps a shell running after its connection closes. This ends closed shells
 * that are idle. A shell that still runs something, such as a dev server, stays, and
 * is checked again when the next terminal closes.
 */
export const createShellCleanupCommand = () => [
  "sh",
  "-c",
  [
    `cd ${terminalDir} || exit 0`,
    'mv "$SANDPILOT_TERMINAL_ID" "$SANDPILOT_TERMINAL_ID.closed" 2>/dev/null',
    "for file in *.closed; do",
    '  [ -f "$file" ] || continue',
    '  pid="$(cat "$file")"',
    // PIDs are reused, for example after the container restarts.
    '  if ! tr "\\0" "\\n" < "/proc/$pid/environ" 2>/dev/null | grep -qx "SANDPILOT_TERMINAL_ID=${file%.closed}"; then',
    '    rm -f "$file"',
    '  elif [ -z "$(ps -o pid= --ppid "$pid")" ]; then',
    '    kill -HUP "$pid" && rm -f "$file"',
    "  fi",
    "done"
  ].join("\n")
];
