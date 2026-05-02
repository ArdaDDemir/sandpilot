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

export type RpcErrorCode =
  | "RUNNER_UNAVAILABLE"
  | "RUNNER_BAD_RESPONSE"
  | "RUNNER_AUTH_FAILED"
  | "RPC_NOT_IMPLEMENTED";

export type RpcError = {
  code: RpcErrorCode;
  message: string;
};

export type RpcResult<T> =
  | T
  | {
      error: RpcError;
    };

export type RunnerHealthResponse = HealthResponse & {
  service: "runner";
};

export type RunnerHealthProxyResponse = {
  runner: RunnerHealthResponse;
};

export type CodexAuthStartRequest = {
  providerAccountId: string;
  userId: string;
};

export type CodexAuthStartResponse = {
  status: "PENDING";
  message: string;
};

export type CodexAuthStatusRequest = {
  providerAccountId: string;
  userId: string;
};

export type CodexAuthStatusResponse = {
  status: "NOT_STARTED" | "PENDING" | "CONNECTED" | "ERROR" | "TIMEOUT" | "CANCELLED";
  message: string;
};

export type CodexAuthDisconnectRequest = {
  userId: string;
};

export type CodexAuthDisconnectResponse = {
  status: "DISCONNECTED";
  message: string;
};

export type CodexAuthCancelRequest = {
  userId: string;
};

export type CodexAuthCancelResponse = {
  status: "CANCELLED";
  message: string;
};

export type CodexAuthEvent =
  | {
      type: "output";
      stream: "stdout" | "stderr";
      line: string;
      createdAt: string;
    }
  | {
      type: "status";
      status: "CONNECTING" | "CONNECTED" | "ERROR" | "TIMEOUT" | "CANCELLED";
      message: string;
      createdAt: string;
    };

export type WorkspaceCreateRequest = {
  userId: string;
  workspaceId: string;
  repoUrl?: string | null;
};

export type WorkspaceCreateResponse = {
  status: "STUBBED";
  workspaceId: string;
  message: string;
};

export type StartTerminalRequest = {
  workspaceId: string;
  agentSessionId?: string | null;
};

export type StartTerminalResponse = {
  status: "STUBBED";
  terminalId: string;
  message: string;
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
