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

export type ProviderKind = "CODEX" | "CLAUDE" | "OPENCODE" | "GITHUB";

export type ProviderStatus =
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

export type ProviderCard = {
  provider: ProviderKind;
  name: string;
  description: string;
  helperText: string;
  status: ProviderStatus;
  authMode: ProviderAuthMode;
  displayName: string | null;
  lastVerifiedAt: string | null;
  hasCredential: boolean;
};

export type AiProvider = ProviderKind;
export type ProviderConnectionStatus = ProviderStatus;
export type ProviderSummary = ProviderCard;

export type ProvidersResponse = {
  providers: ProviderCard[];
};

export type ProviderConnectResponse = {
  provider: ProviderCard;
};

export type ProviderDisconnectResponse = {
  provider: ProviderCard;
};

export type ProviderActionResponse = ProviderConnectResponse;

export type RpcErrorCode =
  | "RUNNER_UNAVAILABLE"
  | "RUNNER_BAD_RESPONSE"
  | "CODEX_CLI_NOT_FOUND"
  | "DOCKER_OPERATION_FAILED"
  | "INVALID_WORKSPACE_ID"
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
  codexCli: {
    available: boolean;
  };
  secretsDir: string;
  version: string;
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
  workspaceId: string;
  repoUrl?: string | null;
};

export type WorkspaceCreateResponse = {
  status: "RUNNING";
  workspaceId: string;
  containerId: string;
  volumeName: string;
};

export type WorkspaceLifecycleRequest = {
  containerId: string;
};

export type WorkspaceStatus =
  | "CREATING"
  | "STOPPED"
  | "RUNNING"
  | "ERROR";

export type WorkspaceLifecycleResponse = {
  status: WorkspaceStatus;
};

export type WorkspaceInspectResponse = WorkspaceLifecycleResponse & {
  containerId: string;
};

export type WorkspaceCard = {
  id: string;
  name: string;
  repoUrl: string | null;
  defaultBranch: string | null;
  containerId: string | null;
  volumeName: string | null;
  status: WorkspaceStatus;
  createdAt: string;
  updatedAt: string;
};

export type WorkspacesResponse = {
  workspaces: WorkspaceCard[];
};

export type WorkspaceResponse = {
  workspace: WorkspaceCard;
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
    description: "Connect Codex auth to run Codex sessions inside Sandpilot workspaces.",
    helperText: "Used for future Codex-powered coding sessions."
  },
  {
    provider: "CLAUDE",
    name: "Claude Code",
    description: "Connect Claude Code or API credentials for Claude-powered coding sessions.",
    helperText: "Used for future Claude Code sessions inside workspaces."
  },
  {
    provider: "OPENCODE",
    name: "OpenCode",
    description: "Connect OpenCode-compatible provider credentials.",
    helperText: "Used for future OpenCode-compatible coding sessions."
  },
  {
    provider: "GITHUB",
    name: "GitHub",
    description: "Connect GitHub credentials for clone, push, and pull request workflows.",
    helperText: "Used for repository clone, push, and pull request workflows."
  }
] as const satisfies ReadonlyArray<{
  provider: ProviderKind;
  name: string;
  description: string;
  helperText: string;
}>;
