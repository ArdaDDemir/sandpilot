export type ServiceName = "api" | "runner";

export type HealthResponse = {
  status: "ok";
  service: ServiceName;
};

export type AuthUser = {
  id: string;
  email: string;
  name: string | null;
};

export type AuthResponse = {
  user: AuthUser;
};

export type AuthErrorResponse = {
  error: string;
};

export type AiProvider = "CODEX" | "CLAUDE" | "OPENCODE" | "GITHUB";

export type ProviderConnectionStatus =
  | "DISCONNECTED"
  | "CONNECTING"
  | "CONNECTED"
  | "ERROR";

export type ProviderAuthMode =
  | "DEVICE_AUTH"
  | "API_KEY"
  | "SSH_KEY"
  | "OAUTH_FILE"
  | "UNKNOWN";

export type ProviderSummary = {
  provider: AiProvider;
  name: string;
  description: string;
  status: ProviderConnectionStatus;
  authMode: ProviderAuthMode;
  displayName: string | null;
  lastVerifiedAt: string | null;
  hasCredential: boolean;
};

export type ProvidersResponse = {
  providers: ProviderSummary[];
};

export type ProviderActionResponse = {
  provider: ProviderSummary;
};

export const providerCatalog = [
  {
    provider: "CODEX",
    name: "Codex",
    description: "Connect Codex auth for running Codex sessions in workspaces."
  },
  {
    provider: "CLAUDE",
    name: "Claude Code",
    description: "Prepare Claude Code account access for future agent sessions."
  },
  {
    provider: "OPENCODE",
    name: "OpenCode",
    description: "Connect OpenCode credentials for self-hosted coding workflows."
  },
  {
    provider: "GITHUB",
    name: "GitHub",
    description: "Connect GitHub for repository access and future push workflows."
  }
] as const satisfies ReadonlyArray<{
  provider: AiProvider;
  name: string;
  description: string;
}>;
