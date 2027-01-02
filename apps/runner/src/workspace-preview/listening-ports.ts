import { worktreeRoot, type ListeningPort } from "@sandpilot/shared";
import { gatewayPort } from "../workspace-network/container-tunnel.js";

/**
 * Prints the sockets, and the folder and command of each process behind them. Images of
 * older versions, and of users, may have no ss. They then have no list.
 */
export const listeningPortsScript = `
sockets=$(ss -Hltnp 2>/dev/null) || { echo unavailable; exit 0; }
printf '%s\\n' "$sockets"
printf '%s\\n' "$sockets" | grep -o 'pid=[0-9]*' | sort -u | while IFS='=' read -r _ pid; do
  printf 'process\\t%s\\t%s\\t' "$pid" "$(readlink "/proc/$pid/cwd")"
  tr '\\0\\t\\n' '\\t  ' < "/proc/$pid/cmdline" 2>/dev/null | head -c 1000
  printf '\\n'
done
`;

/** They listen for their own windows, and not for an app. */
const agentPrograms = new Set(["claude", "codex", "opencode"]);
const runtimes = new Set(["bun", "node", "python", "ruby"]);

const baseName = (path: string) => path.split("/").at(-1) ?? "";

/** The program that a person would name, such as vite. Arguments can contain secrets. */
const programFrom = (command: string[]) => {
  const [first = "", ...rest] = command;
  // Next.js and others replace the command by a title with their version.
  const name = baseName(first.startsWith("/") ? first : (first.split(" ")[0] ?? ""));

  if (
    !runtimes.has(name.replace(/[\d.]+$/, "")) ||
    rest.some((part) => /^(?:-[cep]|--eval|--print)$/.test(part))
  ) {
    return name;
  }

  const module = rest.indexOf("-m");
  const script =
    module === -1 ? rest.find((part) => !part.startsWith("-")) : rest[module + 1];

  return script ? baseName(script).replace(/\.[cm]?js$/, "") : name;
};

const folderFrom = (path: string) =>
  path.startsWith(`${worktreeRoot}/`)
    ? (path.slice(worktreeRoot.length + 1).split("/")[0] ?? null)
    : null;

export const parseListeningPorts = (output: string): ListeningPort[] | null => {
  const lines = output.split("\n");

  if (lines[0] === "unavailable") {
    return null;
  }

  const processes = new Map(
    lines
      .filter((line) => line.startsWith("process\t"))
      .map((line) => {
        const [, pid = "", path = "", ...command] = line.split("\t");

        return [
          pid,
          { program: programFrom(command.filter(Boolean)), worktree: folderFrom(path) }
        ];
      })
  );
  const ports = new Map<number, ListeningPort>();

  for (const line of lines) {
    const port = Number(/^LISTEN\s+\d+\s+\d+\s+\S+:(\d+)\s/.exec(line)?.[1]);
    const users = [...line.matchAll(/\("([^"]*)",pid=(\d+)/g)];
    const found = users.flatMap(([, , pid = ""]) => processes.get(pid) ?? [])[0];

    if (
      port &&
      port !== gatewayPort &&
      !users.some(([, name = ""]) => agentPrograms.has(name)) &&
      !agentPrograms.has(found?.program ?? "") &&
      // The same server can listen on an IPv4 and an IPv6 address.
      !ports.has(port)
    ) {
      ports.set(port, {
        port,
        program: found?.program || null,
        worktree: found?.worktree ?? null
      });
    }
  }

  return [...ports.values()].sort((left, right) => left.port - right.port);
};
