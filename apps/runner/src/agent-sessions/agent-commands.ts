import type { AgentModelProvider, TerminalAgentProvider } from "@sandpilot/shared";

// The gateway replaces this value with the key. Agents refuse to start without one.
const placeholderKey = "sandpilot-adds-the-key";

/** Where the API of each provider starts, as OpenCode expects it. */
const apiPaths: Record<AgentModelProvider, string> = {
  anthropic: "/v1",
  google: "/v1beta",
  openai: "/v1",
  opencode: "/zen/v1",
  openrouter: "/api/v1"
};

const safeSessionIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const claudeAccountsRoot = "/home/agent/.claude-accounts";

const claudeScript = [
  // Accounts share their conversations, so that another one can continue them.
  'if [ -n "${CLAUDE_CONFIG_DIR:-}" ]; then',
  '  mkdir -p "$HOME/.claude/projects" "$CLAUDE_CONFIG_DIR"',
  '  [ -e "$CLAUDE_CONFIG_DIR/projects" ] || ln -s "$HOME/.claude/projects" "$CLAUDE_CONFIG_DIR/projects"',
  "fi",
  // Claude Code stores nothing before the first prompt, and refuses to resume such a session.
  'for transcript in "$HOME"/.claude/projects/*/"$1".jsonl; do',
  '  if [ -f "$transcript" ]; then exec claude --resume "$1"; fi',
  "done",
  'exec claude --session-id "$1"'
].join("\n");

/** Takes the address that `openModelAccess` returned, or null to use a login. */
export const codexLaunchFor = (
  resumeSessionId: string | null,
  modelUrl: string | null
): { command: string[]; env: string[] } => ({
  command: [
    "codex",
    ...(modelUrl
      ? [
          'model_provider="sandpilot"',
          'model_providers.sandpilot.name="OpenAI"',
          `model_providers.sandpilot.base_url="${modelUrl}${apiPaths.openai}"`,
          'model_providers.sandpilot.env_key="SANDPILOT_MODEL_KEY"',
          'model_providers.sandpilot.wire_api="responses"'
        ].flatMap((setting) => ["-c", setting])
      : []),
    ...(resumeSessionId ? ["resume", resumeSessionId] : []),
    "--no-alt-screen"
  ],
  env: modelUrl ? [`SANDPILOT_MODEL_KEY=${placeholderKey}`] : []
});

/**
 * Starts a new conversation or continues the one that has this id. Returns null when
 * the input cannot be used safely.
 */
export const agentLaunchFor = (
  provider: TerminalAgentProvider,
  providerSessionId: string,
  modelProvider: AgentModelProvider | null,
  loginProfile: string | null = null
): {
  binary: string;
  command: string[];
  /** Takes the address that `openModelAccess` returned. */
  env: (modelUrl: string | null) => string[];
} | null => {
  if (!safeSessionIdPattern.test(providerSessionId)) {
    return null;
  }

  if (loginProfile !== null && !safeSessionIdPattern.test(loginProfile)) {
    return null;
  }

  if (modelProvider && !(modelProvider in apiPaths)) {
    return null;
  }

  if (provider === "CLAUDE") {
    return {
      binary: "claude",
      command: ["sh", "-c", claudeScript, "sandpilot-claude", providerSessionId],
      // The image pins the version, and the agent user cannot write to it.
      env: (modelUrl) => [
        ...(modelUrl
          ? [`ANTHROPIC_BASE_URL=${modelUrl}`, `ANTHROPIC_AUTH_TOKEN=${placeholderKey}`]
          : loginProfile
            ? [`CLAUDE_CONFIG_DIR=${claudeAccountsRoot}/${loginProfile}`]
            : []),
        "DISABLE_AUTOUPDATER=1"
      ]
    };
  }

  if (provider === "OPENCODE" && modelProvider) {
    return {
      binary: "opencode",
      // The minimal interface keeps a readable transcript. A private server ends with
      // the session, unlike the shared background one.
      command: ["opencode", "mini", "--standalone", "--session", providerSessionId],
      env: (modelUrl) => [
        // Without this list, OpenCode can send prompts to its own free models.
        `OPENCODE_CONFIG_CONTENT=${JSON.stringify({
          enabled_providers: [modelProvider],
          provider: {
            [modelProvider]: {
              options: {
                apiKey: placeholderKey,
                baseURL: `${modelUrl ?? ""}${apiPaths[modelProvider]}`
              }
            }
          },
          share: "disabled",
          update: "disable"
        })}`,
        // Configuration in a repository can redirect prompts to another server, and can
        // load plugins.
        "OPENCODE_CONFIG_PROJECT_DISABLE=1"
      ]
    };
  }

  return null;
};
