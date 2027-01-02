import type { AgentChatEntry, AgentChatResponse, AgentProvider } from "@sandpilot/shared";
import { sanitizeAgentOutput } from "../agent-sessions/agent-output.js";
import type { DockerWorkspaceExecClient } from "../workspace-exec/exec-service.js";
import { chatScript } from "./chat-script.js";
import { claudeEntries } from "./claude-chat.js";
import { codexEntries } from "./codex-chat.js";
import { openCodeEntries } from "./opencode-chat.js";

const entriesFrom: Record<AgentProvider, (records: unknown[]) => AgentChatEntry[]> = {
  CLAUDE: claudeEntries,
  CODEX: codexEntries,
  OPENCODE: openCodeEntries
};

export type AgentChatReader = (request: {
  /** Codex has a folder for every session, and the newest conversation in it counts. */
  codexHome: string;
  containerId: string;
  /** The id that the other agents got with their start. */
  conversation: string;
  cursor: string | null;
  provider: AgentProvider;
}) => Promise<Omit<AgentChatResponse, "activity" | "question">>;

/** Agents can read a credential in a file and repeat it. */
const withoutCredentials = (entry: AgentChatEntry) =>
  Object.fromEntries(
    Object.entries(entry).map(([key, value]) => [
      key,
      typeof value === "string" ? sanitizeAgentOutput(value) : value
    ])
  ) as AgentChatEntry;

/** Reads the files of the agents, because their terminals show only parts of them. */
export const createAgentChatReader =
  (dockerClient: DockerWorkspaceExecClient): AgentChatReader =>
  async ({ containerId, provider, ...request }) => {
    const { exitCode, stderr, stdout } = await dockerClient.exec({
      argv: [
        // Every request starts this again, so one that hangs must end.
        "timeout",
        "--signal=KILL",
        "30",
        "env",
        "HOME=/home/agent",
        "node",
        // Node 22 warns about its SQLite module.
        "--no-warnings",
        "-e",
        chatScript,
        JSON.stringify({ ...request, provider })
      ],
      containerId
    });

    if (exitCode !== 0) {
      throw new Error(`The conversation could not be read: ${stderr.slice(0, 500)}`);
    }

    const { records, ...rest } = JSON.parse(stdout) as {
      cursor: string | null;
      records: unknown[];
      reset: boolean;
      truncated: boolean;
    };

    return { ...rest, entries: entriesFrom[provider](records).map(withoutCredentials) };
  };
