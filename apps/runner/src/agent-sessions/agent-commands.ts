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
  'id="$1"; shift',
  // With a key there is nothing to sign in to, so the pages of the first start are left out.
  // Claude Code still asks whether the folder can be trusted.
  'if [ -n "${ANTHROPIC_AUTH_TOKEN:-}" ] && [ ! -e "$HOME/.claude.json" ]; then',
  `  printf %s '{"hasCompletedOnboarding":true,"theme":"dark"}' > "$HOME/.claude.json"`,
  "fi",
  // Accounts share their conversations, so that another one can continue them.
  'if [ -n "${CLAUDE_CONFIG_DIR:-}" ]; then',
  '  mkdir -p "$HOME/.claude/projects" "$CLAUDE_CONFIG_DIR"',
  '  [ -e "$CLAUDE_CONFIG_DIR/projects" ] || ln -s "$HOME/.claude/projects" "$CLAUDE_CONFIG_DIR/projects"',
  "fi",
  // The hook below writes down which conversation is open, because /clear starts another one.
  'export SANDPILOT_CONVERSATION="$HOME/.claude/sandpilot/$id"',
  'mkdir -p "$HOME/.claude/sandpilot"',
  `current="$(sed -n 's/.*"session_id" *: *"\\([A-Za-z0-9-]*\\)".*/\\1/p' "$SANDPILOT_CONVERSATION" 2> /dev/null | head -n 1)"`,
  // Claude Code stores nothing before the first prompt, and refuses to resume such a session.
  'for conversation in "$current" "$id"; do',
  '  for transcript in "$HOME"/.claude/projects/*/"$conversation".jsonl; do',
  '    if [ -f "$transcript" ]; then exec claude --resume "$conversation" "$@"; fi',
  "  done",
  "done",
  'exec claude --session-id "$id" "$@"'
].join("\n");

const claudeSettings = JSON.stringify({
  hooks: {
    SessionStart: [
      { hooks: [{ command: 'cat > "$SANDPILOT_CONVERSATION"', type: "command" }] }
    ]
  }
});

// Every session has a CODEX_HOME of its own. "codex resume --last" would leave out the
// conversations that started with another kind of account.
const codexResumeScript = [
  'prompt="$1"; shift',
  'for rollout in $(ls -t "$CODEX_HOME"/sessions/*/*/*/rollout-*.jsonl 2> /dev/null); do',
  // An agent that Codex starts for a part of the work has a conversation of its own.
  `  if ! head -n 1 "$rollout" | grep -q '"source":{"subagent"'; then`,
  `    last="$(printf %s "$rollout" | grep -oE '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.jsonl$')"`,
  '    exec codex "$@" resume "${last%.jsonl}" --no-alt-screen ${prompt:+-- "$prompt"}',
  "  fi",
  "done",
  'exec codex "$@" --no-alt-screen ${prompt:+-- "$prompt"}'
].join("\n");

export const codexLaunchFor = ({
  modelUrl,
  prompt = null,
  resume = false
}: {
  /** The address that `openModelAccess` returned, or null to use a login. */
  modelUrl: string | null;
  prompt?: string | null;
  /** Continues the last conversation in the CODEX_HOME of the session. */
  resume?: boolean;
}): { command: string[]; env: string[] } => {
  const settings = [
    // The sandbox of Codex needs rights that a container does not have, and without it every
    // command fails. The container is what keeps the agent apart from the server.
    'sandbox_mode="danger-full-access"',
    ...(modelUrl
      ? [
          'model_provider="sandpilot"',
          'model_providers.sandpilot.name="OpenAI"',
          `model_providers.sandpilot.base_url="${modelUrl}${apiPaths.openai}"`,
          'model_providers.sandpilot.env_key="SANDPILOT_MODEL_KEY"',
          'model_providers.sandpilot.wire_api="responses"'
        ]
      : [])
  ].flatMap((setting) => ["-c", setting]);

  return {
    command: resume
      ? ["sh", "-c", codexResumeScript, "sandpilot-codex", prompt ?? "", ...settings]
      : ["codex", ...settings, "--no-alt-screen", ...(prompt ? ["--", prompt] : [])],
    env: modelUrl ? [`SANDPILOT_MODEL_KEY=${placeholderKey}`] : []
  };
};

/**
 * Starts a new conversation or continues the one that has this id. Returns null when
 * the input cannot be used safely.
 */
export const agentLaunchFor = ({
  loginProfile = null,
  modelProvider,
  prompt = null,
  provider,
  providerSessionId
}: {
  loginProfile?: string | null;
  modelProvider: AgentModelProvider | null;
  prompt?: string | null;
  provider: TerminalAgentProvider;
  providerSessionId: string;
}): {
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
      command: [
        "sh",
        "-c",
        claudeScript,
        "sandpilot-claude",
        providerSessionId,
        "--settings",
        claudeSettings,
        ...(prompt ? ["--", prompt] : [])
      ],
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
      command: [
        "opencode",
        "mini",
        "--standalone",
        "--session",
        providerSessionId,
        ...(prompt ? [`--prompt=${prompt}`] : [])
      ],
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
