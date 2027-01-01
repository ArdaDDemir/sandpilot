import type {
  AgentCredential,
  AgentModelProvider,
  TerminalAgentProvider
} from "@sandpilot/shared";

const keyVariables: Record<AgentModelProvider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  google: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
  opencode: "OPENCODE_API_KEY",
  openrouter: "OPENROUTER_API_KEY"
};

const safeSessionIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

// Claude Code stores nothing before the first prompt, and refuses to resume such a session.
const claudeScript = [
  'for transcript in "$HOME"/.claude/projects/*/"$1".jsonl; do',
  '  if [ -f "$transcript" ]; then exec claude --resume "$1"; fi',
  "done",
  'exec claude --session-id "$1"'
].join("\n");

/**
 * Starts a new conversation or continues the one that has this id. Returns null when
 * the input cannot be used safely.
 */
export const agentLaunchFor = (
  provider: TerminalAgentProvider,
  providerSessionId: string,
  credential: AgentCredential | null
): { binary: string; command: string[]; env: string[] } | null => {
  if (!safeSessionIdPattern.test(providerSessionId)) {
    return null;
  }

  const keyVariable = credential ? keyVariables[credential.modelProvider] : undefined;

  if (credential && !keyVariable) {
    return null;
  }

  const env = credential ? [`${keyVariable}=${credential.apiKey}`] : [];

  if (provider === "CLAUDE") {
    return {
      binary: "claude",
      command: ["sh", "-c", claudeScript, "sandpilot-claude", providerSessionId],
      // The image pins the version, and the agent user cannot write to it.
      env: [...env, "DISABLE_AUTOUPDATER=1"]
    };
  }

  if (provider === "OPENCODE" && credential) {
    return {
      binary: "opencode",
      // The minimal interface keeps a readable transcript. A private server ends with
      // the session, unlike the shared background one.
      command: ["opencode", "mini", "--standalone", "--session", providerSessionId],
      env: [
        ...env,
        // Without this list, OpenCode can send prompts to its own free models.
        `OPENCODE_CONFIG_CONTENT=${JSON.stringify({
          enabled_providers: [credential.modelProvider],
          share: "disabled",
          update: "disable"
        })}`,
        // Configuration in a repository can redirect requests, and with them the key,
        // to another server, and can load plugins.
        "OPENCODE_CONFIG_PROJECT_DISABLE=1"
      ]
    };
  }

  return null;
};
