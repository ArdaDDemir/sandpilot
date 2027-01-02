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

/**
 * LOGIN means a subscription. Sandpilot stores the one of Codex. Claude Code keeps its
 * own in each workspace.
 */
export type ProviderAccountKind = "API_KEY" | "LOGIN";

export type ProviderAccount = {
  id: string;
  /** What the key belongs to, such as a model provider or a GitHub user. */
  detail: string | null;
  kind: ProviderAccountKind;
  label: string;
  status: ProviderStatus;
};

export type ProviderCard = {
  provider: ProviderKind;
  name: string;
  description: string;
  accounts: ProviderAccount[];
};

export type AiProvider = ProviderKind;
export type ProviderConnectionStatus = ProviderStatus;
export type ProviderSummary = ProviderCard;

export type ProvidersResponse = {
  providers: ProviderCard[];
};

/** Adds an account, or gives an existing one a new key or login. */
export type ProviderAccountRequest = {
  kind?: ProviderAccountKind;
  label?: string;
  /** Used for OpenCode only. The other agents have a fixed one. */
  modelProvider?: AgentModelProvider;
  token?: string;
};

export type ProviderAccountResponse = {
  account: ProviderAccount;
};

export const maxAccountLabelLength = 60;

/** Model providers whose API keys Sandpilot can hand to an agent. */
export const agentModelProviders = [
  { id: "anthropic", name: "Anthropic" },
  { id: "openai", name: "OpenAI" },
  { id: "google", name: "Google Gemini" },
  { id: "openrouter", name: "OpenRouter" },
  { id: "opencode", name: "OpenCode Zen" }
] as const;

export type AgentModelProvider = (typeof agentModelProviders)[number]["id"];

export type AgentCredential = {
  apiKey: string;
  modelProvider: AgentModelProvider;
};

export type RpcErrorCode =
  | "RUNNER_UNAVAILABLE"
  | "RUNNER_UNREACHABLE"
  | "RUNNER_BAD_RESPONSE"
  | "CODEX_CLI_NOT_FOUND"
  | "CODEX_CREDENTIALS_NOT_FOUND"
  | "DOCKER_CONTAINER_NOT_FOUND"
  | "DOCKER_OPERATION_FAILED"
  | "WORKSPACE_DELETE_FAILED"
  | "GIT_CLONE_FAILED"
  | "AGENT_CHAT_UNAVAILABLE"
  | "AGENT_CLI_NOT_FOUND"
  | "AGENT_INPUT_NOT_SENT"
  | "AGENT_QUESTION_CHANGED"
  | "AGENT_QUESTION_OPEN"
  | "AGENT_SESSION_ALREADY_RUNNING"
  | "AGENT_SESSION_NOT_RUNNING"
  | "AGENT_SESSION_START_FAILED"
  | "WORKSPACE_NOT_RUNNING"
  | "FILE_TOO_LARGE"
  | "BINARY_FILE_NOT_SUPPORTED"
  | "INVALID_ALLOWED_HOSTS"
  | "INVALID_FILE_PATH"
  | "FILE_OPERATION_FAILED"
  | "GIT_OPERATION_FAILED"
  | "INVALID_GIT_INPUT"
  | "INVALID_PREVIEW_PORT"
  | "PREVIEW_PROXY_FAILED"
  | "WORKSPACE_EXEC_FAILED"
  | "WORKSPACE_EXEC_NOT_ALLOWED"
  | "INVALID_REPO_URL"
  | "INVALID_WORKSPACE_ID"
  | "RPC_NOT_IMPLEMENTED"
  | "WORKSPACE_NOT_EMPTY"
  | "WORKSPACE_NOT_LIMITED"
  | "WORKTREE_HAS_CHANGES";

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

export type DiagnosticStatus = "OK" | "WARNING" | "ERROR";

export type DiagnosticCheck = {
  id: string;
  label: string;
  status: DiagnosticStatus;
  message: string;
  fix?: string;
};

export type RunnerDiagnosticsResponse = {
  service: "runner";
  checkedAt: string;
  checks: DiagnosticCheck[];
};

export type SystemDiagnosticsResponse = {
  service: "api";
  checkedAt: string;
  checks: DiagnosticCheck[];
  runner: RunnerDiagnosticsResponse | null;
};

export type CodexLogin = {
  /** Null for a login from before accounts had their own directory. */
  accountId: string | null;
  userId: string;
};

export type CodexAuthStartRequest = CodexLogin & {
  /** Uses the login of the server when there is one. */
  importLocal: boolean;
};

export type CodexAuthStartResponse = {
  status: "PENDING" | "CONNECTED";
  message: string;
};

export type CodexAuthStatusResponse = {
  status: "NOT_STARTED" | "PENDING" | "CONNECTED" | "ERROR" | "TIMEOUT" | "CANCELLED";
  message: string;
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
  /** Null to use the setting of the operator. */
  allowedHosts?: string[] | null;
  gitAuthHeader?: string | null;
  userId: string;
  workspaceId: string;
  repoUrl?: string | null;
};

export type WorkspaceCreateResponse = {
  status: "RUNNING";
  workspaceId: string;
  containerId: string;
  defaultBranch: string | null;
  volumeName: string;
};

export type WorkspaceLifecycleRequest = {
  containerId: string;
};

export type WorkspaceDeleteRequest = {
  removeVolume?: boolean;
  volumeName?: string | null;
  workspaceId: string;
};

export type WorkspaceDeleteResponse = {
  containerRemoved: boolean;
  volumeRemoved: boolean;
};

export type WorkspaceDeleteApiResponse = {
  deleted: true;
  cleanup: WorkspaceDeleteResponse;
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

export type WorkspaceExecRequest = {
  containerId: string;
  argv: string[];
};

export type WorkspaceExecResponse = {
  stdout: string;
  stderr: string;
  exitCode: number;
};

const safeGitPathPattern = /^[A-Za-z0-9._~/-]+$/;

export const validateWorkspaceExecArgv = (
  value: unknown
): { ok: true; argv: string[] } | { ok: false; error: string } => {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > 12 ||
    !value.every((item) => typeof item === "string" && item.length > 0)
  ) {
    return {
      ok: false,
      error: "Command is not allowed"
    };
  }

  const argv = value.map((item) => item.trim());
  const command = argv[0];

  if (command === "whoami" && argv.length === 1) {
    return { ok: true, argv };
  }

  if (command === "pwd" && argv.length === 1) {
    return { ok: true, argv };
  }

  if (
    (command === "python3" || command === "node") &&
    argv.length === 2 &&
    argv[1] === "--version"
  ) {
    return { ok: true, argv };
  }

  if (command === "git") {
    const subcommand = argv[1];

    if (argv.length === 2 && (subcommand === "--version" || subcommand === "init")) {
      return { ok: true, argv };
    }

    if (
      argv.length === 4 &&
      subcommand === "config" &&
      (argv[2] === "user.email" || argv[2] === "user.name") &&
      !/[\r\n\0]/.test(argv[3] ?? "")
    ) {
      return { ok: true, argv };
    }

    if (
      argv.length === 3 &&
      subcommand === "add" &&
      safeGitPathPattern.test(argv[2] ?? "") &&
      !argv[2]?.includes("..")
    ) {
      return { ok: true, argv };
    }

    if (
      argv.length === 4 &&
      subcommand === "commit" &&
      argv[2] === "-m" &&
      !/[\r\n\0]/.test(argv[3] ?? "")
    ) {
      return { ok: true, argv };
    }
  }

  return {
    ok: false,
    error: "Command is not allowed"
  };
};

/**
 * Agents that work at the same time each get a folder with their own branch. Git makes it
 * as a worktree. It is inside the workspace, because only that volume is kept.
 */
export const worktreeRoot = "/workspace/.sandpilot/worktrees";

const worktreeNamePattern = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

export const isWorktreeName = (value: unknown): value is string =>
  typeof value === "string" && worktreeNamePattern.test(value);

/** Returns null for the project folder, and for any other path. */
export const worktreeNameOf = (path: string | null | undefined) => {
  const name = path?.startsWith(`${worktreeRoot}/`)
    ? path.slice(worktreeRoot.length + 1)
    : null;

  return isWorktreeName(name) ? name : null;
};

/** Lower-case letters, digits and dashes, for the names of branches and folders. */
export const slugOf = (text: string, maxLength = 40) => {
  const slug = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u0131/g, "i")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  if (slug.length <= maxLength) {
    return slug;
  }

  // Ends with a whole word, unless the first one is too long.
  const lastBreak = slug.lastIndexOf("-", maxLength);

  return slug.slice(0, lastBreak > 0 ? lastBreak : maxLength);
};

type RepeatingTerminal = {
  cols: number;
  parser: {
    registerCsiHandler(
      sequence: { final: string },
      callback: (parameters: (number | number[])[]) => boolean
    ): unknown;
  };
  rows: number;
};

/**
 * A program can tell a terminal to repeat a step two billion times, which would stop the
 * runner or the page for minutes. No screen needs more steps than it has lines or columns.
 */
export const limitTerminalRepeats = (terminal: RepeatingTerminal) => {
  // These repeat a character, move between tab stops, insert and delete lines, and scroll.
  for (const final of ["b", "I", "Z", "L", "M", "S", "T"]) {
    terminal.parser.registerCsiHandler(
      { final },
      ([count]) => Number(count) > Math.max(terminal.cols, terminal.rows)
    );
  }
};

export type WorkspaceFolder = {
  containerId: string;
  /** The name of a folder in `worktreeRoot`. Without it, the project folder is meant. */
  worktree?: string | null;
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

export type AuditEventCard = {
  id: string;
  userId: string;
  workspaceId: string | null;
  action: string;
  subjectType: string;
  subjectId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

export type AuditEventsResponse = {
  auditEvents: AuditEventCard[];
};

const unsafeRepoUrlPattern = /[\s;&|`$<>(){}[\]\\]/;
const gitSshStylePattern =
  /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[A-Za-z0-9._~/-]+(?:\.git)?$/;
const safeRepoPathPattern = /^\/?[A-Za-z0-9._~/-]+(?:\.git)?$/;

/** Stands for what agents, Git and package managers need. */
export const defaultHostsEntry = "default";

const maxAllowedHosts = 200;
const hostPattern =
  /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/** Reads entries such as default, example.com and *.example.org. */
export const validateAllowedHosts = (
  value: unknown
): { ok: true; allowedHosts: string[] } | { ok: false; error: string } => {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxAllowedHosts) {
    return {
      ok: false,
      error: `Name between 1 and ${maxAllowedHosts} allowed hosts.`
    };
  }

  const entries = value.map((entry) =>
    typeof entry === "string" ? entry.trim().toLowerCase() : ""
  );
  const invalid = entries.findIndex(
    (entry) => entry !== defaultHostsEntry && !hostPattern.test(entry)
  );

  return invalid === -1
    ? { ok: true, allowedHosts: [...new Set(entries)] }
    : {
        ok: false,
        error: `"${String(value[invalid]).slice(0, 100)}" is not a host name. Use names such as example.com or *.example.com, without a scheme, port or path.`
      };
};

/** What a workspace reaches. */
export type WorkspaceNetworkResponse = {
  /** Null for a limited workspace without a list, which reaches every public host. */
  allowedHosts: string[] | null;
  /** Since the runner started. */
  blockedHosts: string[];
  /** False for a workspace with a network of its own, which cannot be limited later. */
  isLimited: boolean;
};

export type WorkspaceNetworkRequest = {
  containerId: string;
};

export type WorkspaceNetworkUpdateRequest = WorkspaceNetworkRequest & {
  allowedHosts: string[];
};

export const validateWorkspaceRepoUrl = (
  value: string
): { ok: true; repoUrl: string } | { ok: false; error: string } => {
  const repoUrl = value.trim();

  if (!repoUrl || repoUrl.startsWith("-") || unsafeRepoUrlPattern.test(repoUrl)) {
    return {
      ok: false,
      error: "Repository URL is not allowed"
    };
  }

  if (gitSshStylePattern.test(repoUrl) && !repoUrl.includes("..")) {
    return {
      ok: true,
      repoUrl
    };
  }

  try {
    const parsed = new URL(repoUrl);
    const allowedProtocol =
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "ssh:";

    if (
      !allowedProtocol ||
      !parsed.hostname ||
      parsed.username.includes(":") ||
      parsed.password ||
      parsed.pathname.includes("..") ||
      !safeRepoPathPattern.test(parsed.pathname)
    ) {
      return {
        ok: false,
        error: "Repository URL is not allowed"
      };
    }

    return {
      ok: true,
      repoUrl
    };
  } catch {
    return {
      ok: false,
      error: "Repository URL is not allowed"
    };
  }
};

export const parseGitBranchName = (output: string): string | null => {
  const branchName = output.trim();

  if (
    !branchName ||
    branchName === "HEAD" ||
    branchName.length > 255 ||
    /[\r\n\0]/.test(branchName)
  ) {
    return null;
  }

  return branchName;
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

export type TerminalClientMessage =
  | {
      type: "input";
      data: string;
    }
  | {
      type: "resize";
      cols: number;
      rows: number;
    };

export type TerminalServerMessage =
  | {
      type: "connected";
    }
  | {
      type: "output";
      data: string;
    }
  | {
      type: "disconnected";
      message: string;
    }
  | {
      type: "error";
      message: string;
    };

export type AgentProvider = "CODEX" | "CLAUDE" | "OPENCODE";

/** Agents that need nothing but a terminal and, optionally, an API key. */
export type TerminalAgentProvider = Exclude<AgentProvider, "CODEX">;

export const agentNames: Record<AgentProvider, string> = {
  CLAUDE: "Claude Code",
  CODEX: "Codex",
  OPENCODE: "OpenCode"
};

export const agentSessionNotRunningMessage = "Agent session is not running";

export type AgentSessionStatus =
  | "STARTING"
  | "RUNNING"
  | "STOPPED"
  | "ERROR";

/** What a running agent does. "ASKING" means that it shows a question with answers. */
export type AgentActivity = "ASKING" | "WAITING" | "WORKING";

export type AgentSessionCard = {
  id: string;
  /** Null without an account, and when it was removed. */
  accountId: string | null;
  /** Null unless the session runs. */
  activity: AgentActivity | null;
  workspaceId: string;
  provider: AgentProvider;
  status: AgentSessionStatus;
  title: string | null;
  /** The GitHub issue that the session started from. */
  issueNumber: number | null;
  /** Both are null for a session in the project folder. */
  branchName: string | null;
  worktreePath: string | null;
  processId: string | null;
  providerSessionId: string | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AgentSessionResponse = {
  agentSession: AgentSessionCard;
};

export type AgentSessionsResponse = {
  agentSessions: AgentSessionCard[];
};

export type AgentSessionEvent = {
  createdAt: string;
  data: string;
  stream: "STDOUT" | "STDERR" | "STDIN" | "SYSTEM";
};

export type AgentSessionEventsResponse = {
  events: AgentSessionEvent[];
};

/**
 * Null starts Claude Code with the sign-in of the workspace. Without a value, Sandpilot
 * takes the account of the session, or the first one.
 */
export type AgentSessionResumeRequest = {
  accountId?: string | null;
  /** A task to go on with. The agent starts on it at once. */
  prompt?: string | null;
};

export type AgentSessionCreateRequest = AgentSessionResumeRequest & {
  /**
   * Runs the agent on this branch in a folder of its own, next to other agents. Without a
   * branch, it works in the project folder.
   */
  branch?: string | null;
  issueNumber?: number | null;
  provider: AgentProvider;
  title?: string | null;
};

// An agent gets its first prompt as an argument, and Linux allows 128 KiB for one.
export const maxAgentPromptLength = 20_000;
export const maxSessionTitleLength = 200;

export const validateAgentPrompt = (
  value: unknown
): { ok: true; prompt: string } | { ok: false; error: string } => {
  const prompt = typeof value === "string" ? value.trim() : "";

  if (!prompt || prompt.includes("\0")) {
    return { ok: false, error: "Write a message first" };
  }

  return prompt.length > maxAgentPromptLength
    ? { ok: false, error: "A message can have up to 20,000 characters" }
    : { ok: true, prompt };
};

export const validateSessionTitle = (
  value: unknown
): { ok: true; title: string } | { ok: false; error: string } => {
  const title = typeof value === "string" ? value.trim() : "";

  return !title || title.length > maxSessionTitleLength || /[\r\n\0]/.test(title)
    ? { ok: false, error: "A session name must be one line of 1 to 200 characters" }
    : { ok: true, title };
};

/** The first line of a task, as the name of its session. */
export const titleFromPrompt = (prompt: string) => {
  const line = prompt
    .split("\n")
    .map((item) => item.replace(/^#+\s+/, "").trim())
    .find(Boolean);

  return line && line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : (line ?? null);
};

export type RunnerAgentSessionStartRequest = WorkspaceFolder & {
  agentSessionId: string;
  credential: AgentCredential | null;
  /** Keeps the sign-in of a Claude account apart from the others in the workspace. */
  loginProfile?: string | null;
  prompt?: string | null;
  provider: TerminalAgentProvider;
  /** Chosen by the API. An existing conversation with this id is continued. */
  providerSessionId: string;
  workspaceId: string;
};

/** Without a credential, Codex gets the stored login of the account. */
export type RunnerCodexSessionStartRequest = CodexLogin &
  WorkspaceFolder & {
    agentSessionId: string;
    credential: AgentCredential | null;
    prompt?: string | null;
    /** Continues the last conversation of this session. */
    resume?: boolean;
    workspaceId: string;
  };

export type RunnerAgentSessionStartResponse = {
  status: "RUNNING";
  processId: string;
};

export type RunnerCodexWorkspaceDiagnosticsRequest = {
  containerId: string;
};

export type RunnerCodexWorkspaceDiagnosticsResponse = {
  checks: DiagnosticCheck[];
};

export type CodexWorkspaceDiagnosticsResponse = {
  checks: DiagnosticCheck[];
};

/** "attention" means that the agent finished or waits for an answer. */
export type AgentSessionNotice = {
  agentSessionId: string;
  /** True when the agent shows a question with answers. */
  asking?: boolean;
  type: "attention" | "ended";
};

export type NotificationConfigResponse = {
  /** The VAPID key that a browser needs to subscribe. */
  publicKey: string;
};

export type NotificationTestResponse = {
  failed: number;
  sent: number;
};

export type RunnerAgentSessionStopRequest = {
  agentSessionId: string;
};

export type RunnerAgentSessionStopResponse = {
  status: "STOPPED";
};

export type RunnerAgentSessionStatusRequest = {
  agentSessionId: string;
};

export type RunnerAgentSessionStatusResponse = {
  status: "RUNNING" | "STOPPED";
};

export type RunnerAgentActivitiesRequest = {
  workspaceId: string;
};

/** Contains every agent that runs in the workspace, by the id of its session. */
export type RunnerAgentActivitiesResponse = {
  activities: Record<string, AgentActivity>;
};

/** What an agent asks in its terminal, with the answers that it offers. */
export type AgentQuestion = {
  /** False when the terminal shows only the end of the question. */
  complete: boolean;
  /** What the agent wrote above the answers. */
  details: string;
  /** True when the options do not answer it, but only close it. */
  needsTerminal?: boolean;
  /** Another question never has the same id, so an old answer cannot reach it. */
  id: string;
  options: {
    /** Set when more than one answer can be chosen. */
    checked?: boolean;
    description?: string;
    label: string;
    /** True when the agent expects an answer in own words. */
    text?: boolean;
  }[];
};

export type AgentStepAction =
  | "ask"
  | "delegate"
  | "edit"
  | "other"
  | "plan"
  | "read"
  | "run"
  | "search"
  | "web";

export type AgentStepStatus = "DONE" | "FAILED" | "RUNNING";

/**
 * Part of a conversation, as the agent recorded it. An entry replaces an earlier one with
 * the same id, and a "result" completes the step that has its id.
 */
export type AgentChatEntry =
  | {
      at: string | null;
      id: string;
      kind: "message";
      role: "agent" | "user";
      /** Markdown when the agent wrote it. */
      text: string;
    }
  | { at: string | null; id: string; kind: "notice"; text: string }
  | {
      action: AgentStepAction;
      at: string | null;
      /** Changed lines, each with "+", "-" or a space before it. */
      diff: string | null;
      id: string;
      kind: "step";
      output: string | null;
      status: AgentStepStatus;
      /** The command, the file or the search. */
      subject: string;
      /** How the agent calls the tool. */
      tool: string;
    }
  | {
      diff: string | null;
      id: string;
      kind: "result";
      output: string | null;
      status: AgentStepStatus;
    };

export type AgentChatResponse = {
  activity: AgentActivity | null;
  /** Send it with the next request to get only what is new. */
  cursor: string | null;
  entries: AgentChatEntry[];
  question: AgentQuestion | null;
  /** True when the entries replace all earlier ones. */
  reset: boolean;
  /** True when the beginning of the conversation was left out. */
  truncated: boolean;
};

export type RunnerAgentChatRequest = {
  agentSessionId: string;
  containerId: string;
  cursor?: string | null;
  provider: AgentProvider;
  providerSessionId: string | null;
};

export type AgentPromptRequest = {
  prompt: string;
};

export type RunnerAgentPromptRequest = AgentPromptRequest & {
  agentSessionId: string;
};

export type AgentAnswerRequest = {
  /** The position in `options`. */
  option: number;
  questionId: string;
  /** An answer in own words, for an option that takes one. */
  text?: string | null;
};

export type RunnerAgentAnswerRequest = AgentAnswerRequest & {
  agentSessionId: string;
};

export type AgentInputResponse = {
  status: "SENT";
};

export type AgentSessionClientMessage = TerminalClientMessage;
/**
 * `seq` increases for every output message, also across resumed sessions. Buffered
 * output is sent again on reconnect, and the number identifies what was stored.
 */
export type AgentSessionServerMessage = TerminalServerMessage & { seq?: number };

export type WorkspaceFileEntry = {
  name: string;
  path: string;
  type: "file" | "directory";
  size: number | null;
};

export type WorkspaceFilesListRequest = {
  containerId: string;
  path?: string | null;
};

export type WorkspaceFilesListResponse = {
  path: string;
  entries: WorkspaceFileEntry[];
};

export type WorkspaceFileReadRequest = {
  containerId: string;
  path: string;
};

export type WorkspaceFileReadResponse = {
  path: string;
  content: string;
  size: number;
};

export type WorkspaceFileWriteRequest = {
  containerId: string;
  path: string;
  content: string;
};

export type WorkspaceFileWriteResponse = {
  path: string;
  size: number;
};

export type GitChangedFile = {
  /** Set for renames and copies. */
  originalPath?: string;
  path: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
};

export type WorkspaceGitStatusRequest = WorkspaceFolder;

export type WorkspaceGitStatusResponse = {
  files: GitChangedFile[];
};

export type WorkspaceGitDiffRequest = WorkspaceFolder & {
  path?: string | null;
};

export type WorkspaceGitDiffResponse = {
  path: string | null;
  diff: string;
};

export type WorkspaceGitCommandResult = {
  stdout: string;
  stderr: string;
  exitCode: number;
};

export type WorkspaceGitStageRequest = WorkspaceFolder & {
  paths: string[];
};

export type WorkspaceGitStageResponse = WorkspaceGitCommandResult;

export type WorkspaceGitUnstageRequest = WorkspaceFolder & {
  paths: string[];
};

export type WorkspaceGitUnstageResponse = WorkspaceGitCommandResult;

export type WorkspaceGitCommitRequest = WorkspaceFolder & {
  message: string;
};

export type WorkspaceGitCommitResponse = WorkspaceGitCommandResult;

export type WorkspaceGitPushRequest = WorkspaceFolder & {
  gitAuthHeader?: string | null;
  remote?: string | null;
  branch?: string | null;
};

export type WorkspaceGitPushResponse = WorkspaceGitCommandResult & {
  remote: string;
  branch: string;
};

export type GitHubRepository = {
  name: string;
  owner: string;
};

export type WorkspaceGitBranchesRequest = WorkspaceFolder;

export type WorkspaceGitBranchesResponse = {
  /** Local branches, and those of origin that have no local copy yet. */
  branches: string[];
  /** Null while no branch is checked out. */
  current: string | null;
  /** Null unless origin is a repository on github.com. */
  github: GitHubRepository | null;
};

export type WorkspaceGitSwitchRequest = WorkspaceFolder & {
  branch: string;
  create: boolean;
};

export type WorkspaceGitSwitchResponse = WorkspaceGitCommandResult & {
  branch: string;
};

export type WorkspaceWorktree = {
  /** Null while no branch is checked out. */
  branch: string | null;
  name: string;
};

export type WorkspaceWorktreesRequest = {
  containerId: string;
};

export type WorkspaceWorktreesResponse = {
  /** The branch of the project folder. */
  current: string | null;
  worktrees: WorkspaceWorktree[];
};

export type WorkspaceWorktreeAddRequest = {
  /** Starts at the current commit of the project folder, unless the branch exists. */
  branch: string;
  containerId: string;
  /** Puts a folder back that was removed. */
  name?: string | null;
};

export type WorkspaceWorktreeAddResponse = {
  branch: string;
  /** False when the folder was there before. */
  created: boolean;
  name: string;
};

export type WorkspaceWorktreeRemoveRequest = {
  containerId: string;
  /** Deletes changes that are not committed. */
  force: boolean;
  worktree: string;
};

export type WorkspaceWorktreeRemoveResponse = {
  status: "REMOVED";
};

export type GitHubIssue = {
  author: string | null;
  /** False when the author has no write access to the repository. */
  authorIsTrusted: boolean;
  body: string;
  comments: number;
  labels: string[];
  number: number;
  title: string;
  updatedAt: string;
  url: string;
};

export type WorkspaceIssuesResponse = {
  issues: GitHubIssue[];
  nextPage: number | null;
  repository: GitHubRepository;
};

export type WorkspacePullRequestResponse = {
  /** True when the branch already had an open pull request. */
  existing: boolean;
  number: number;
  url: string;
};

export type PullRequestCheck = {
  /** Set when the log can be read: the check is a job of GitHub Actions. */
  jobId: number | null;
  name: string;
  state: "FAILED" | "PASSED" | "PENDING" | "SKIPPED";
  url: string | null;
};

export type PullRequestComment = {
  author: string | null;
  /** False when the author has no write access to the repository. */
  authorIsTrusted: boolean;
  body: string;
};

/** Comments on a line, a review or a comment on the whole pull request. */
export type PullRequestThread = {
  comments: PullRequestComment[];
  id: string;
  /** True when the code under the comment has changed since. */
  isOutdated: boolean;
  /** Null when the file changed so much that GitHub has lost the line. */
  line: number | null;
  /** Null for everything that is not about a file. */
  path: string | null;
  url: string;
};

export type PullRequestStatus = {
  base: string;
  checks: PullRequestCheck[];
  hasConflicts: boolean;
  /** GitHub has more checks than were read, so a failed one can be missing. */
  hasMoreChecks: boolean;
  isDraft: boolean;
  /** Permissions that the token lacks, so that checks can be missing. */
  missingAccess: string[];
  number: number;
  state: "CLOSED" | "MERGED" | "OPEN";
  /** Threads that were resolved on GitHub are left out. */
  threads: PullRequestThread[];
  title: string;
  url: string;
};

export type WorkspacePullRequestStatusResponse = {
  /** Null without a pull request, a repository on GitHub or a connected GitHub account. */
  pullRequest: PullRequestStatus | null;
};

export type WorkspaceCheckLogResponse = {
  /** The part of the log that ends with the error. */
  log: string;
};

const gitHubRemotePattern =
  /^(?:https?:\/\/(?:[^@/\s]+@)?github\.com\/|ssh:\/\/git@github\.com(?::22)?\/|git@github\.com:)([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/i;

/** Returns only the owner and the name, because a remote URL can contain a password. */
export const parseGitHubRemote = (remoteUrl: string): GitHubRepository | null => {
  const match = gitHubRemotePattern.exec(remoteUrl.trim());
  const [, owner, name] = match ?? [];

  return owner && name && name !== "." && name !== ".." ? { name, owner } : null;
};

export const validateGitPathList = (
  value: unknown
): { ok: true; paths: string[] } | { ok: false; error: string } => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 200) {
    return {
      ok: false,
      error: "At least one Git path is required"
    };
  }

  const paths = value.map((item) => (typeof item === "string" ? item.trim() : ""));

  if (
    paths.some(
      (item) =>
        item.length < 1 ||
        item.length > 1000 ||
        item.includes("\0") ||
        item === "." ||
        item === ".." ||
        item.startsWith("../") ||
        item.includes("/../") ||
        item.includes("\\")
    )
  ) {
    return {
      ok: false,
      error: "Git paths must stay inside the workspace repository"
    };
  }

  return {
    ok: true,
    paths: Array.from(new Set(paths))
  };
};

export const validateGitCommitMessage = (
  value: unknown
): { ok: true; message: string } | { ok: false; error: string } => {
  if (typeof value !== "string") {
    return {
      ok: false,
      error: "Commit message is required"
    };
  }

  const message = value.trim();

  if (!message || message.length > 500 || /[\0]/.test(message)) {
    return {
      ok: false,
      error: "Commit message must be between 1 and 500 characters"
    };
  }

  return {
    ok: true,
    message
  };
};

const safeGitRefPattern = /^[A-Za-z0-9._/-]+$/;

export const validateOptionalGitRef = (
  value: unknown,
  fallback: string
): { ok: true; value: string } | { ok: false; error: string } => {
  if (value === null || value === undefined || value === "") {
    return {
      ok: true,
      value: fallback
    };
  }

  if (typeof value !== "string") {
    return {
      ok: false,
      error: "Git reference is invalid"
    };
  }

  const ref = value.trim();

  if (
    !ref ||
    ref.length > 255 ||
    ref.startsWith("-") ||
    ref.includes("..") ||
    /[\r\n\0]/.test(ref) ||
    !safeGitRefPattern.test(ref)
  ) {
    return {
      ok: false,
      error: "Git reference is invalid"
    };
  }

  return {
    ok: true,
    value: ref
  };
};

export const validateGitBranchName = (
  value: unknown
): { ok: true; branch: string } | { ok: false; error: string } => {
  const ref = validateOptionalGitRef(value, "");

  if (!ref.ok || !ref.value) {
    return {
      ok: false,
      error: "Use letters, numbers, dots, dashes, underscores and slashes in the branch name"
    };
  }

  const isInvalid =
    ref.value === "HEAD" ||
    ref.value.endsWith(".") ||
    ref.value
      .split("/")
      .some((part) => !part || part.startsWith(".") || part.endsWith(".lock"));

  return isInvalid
    ? { ok: false, error: "Git does not allow this branch name" }
    : { ok: true, branch: ref.value };
};

export const validatePullRequestInput = (
  value: unknown
):
  | { ok: true; base: string; body: string; draft: boolean; title: string }
  | { ok: false; error: string } => {
  const input = (value && typeof value === "object" ? value : {}) as {
    base?: unknown;
    body?: unknown;
    draft?: unknown;
    title?: unknown;
  };
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const base = validateGitBranchName(input.base);

  if (!title || title.length > 250 || /[\r\n\0]/.test(title)) {
    return { ok: false, error: "Pull request title must be one line of 1 to 250 characters" };
  }

  if (body.length > 20_000) {
    return { ok: false, error: "Pull request description must be 20,000 characters or fewer" };
  }

  return base.ok
    ? { ok: true, base: base.branch, body, draft: input.draft === true, title }
    : { ok: false, error: `Target branch: ${base.error}` };
};

export type PreviewPortStatus = "STARTING" | "RUNNING" | "STOPPED" | "ERROR";

export type PreviewPortCard = {
  id: string;
  workspaceId: string;
  internalPort: number;
  hostname: string | null;
  status: PreviewPortStatus;
  /** The address of the app. */
  previewUrl: string;
  /** Where the dashboard sends the browser, which signs it in to the preview first. */
  openUrl: string;
  createdAt: string;
  updatedAt: string;
};

export type PreviewPortsResponse = {
  previewPorts: PreviewPortCard[];
};

export type PreviewPortResponse = {
  previewPort: PreviewPortCard;
};

/** A server that runs in the workspace. */
export type ListeningPort = {
  port: number;
  /** Such as vite. Null when the process belongs to another user of the container. */
  program: string | null;
  /** The folder of an agent in which it was started, or null. */
  worktree: string | null;
};

export type ListeningPortsResponse = {
  /** Null when the workspace image has no tool that lists them. */
  ports: ListeningPort[] | null;
};

export type ListeningPortsRequest = {
  containerId: string;
};

export type PreviewPortCreateRequest = {
  internalPort: number;
};

export type WorkspacePreviewVerifyRequest = {
  containerId: string;
  internalPort: number;
};

export type WorkspacePreviewVerifyResponse = {
  internalPort: number;
  status: "RUNNING" | "ERROR";
  message?: string;
};

export type WorkspacePreviewProxyRequest = {
  containerId: string;
  internalPort: number;
  path: string;
};

export type WorkspacePreviewProxyResponse = {
  statusCode: number;
  headers: Record<string, string | string[]>;
  bodyBase64: string;
};

export const validatePreviewInternalPort = (
  value: unknown
): { ok: true; internalPort: number } | { ok: false; error: string } => {
  const internalPort =
    typeof value === "number" && Number.isInteger(value) ? value : Number.NaN;

  if (internalPort < 1 || internalPort > 65535) {
    return {
      ok: false,
      error: "Preview port must be between 1 and 65535"
    };
  }

  return {
    ok: true,
    internalPort
  };
};

export const providerCatalog = [
  {
    provider: "CODEX",
    name: "Codex",
    description: "Use ChatGPT logins, OpenAI API keys, or both."
  },
  {
    provider: "CLAUDE",
    name: "Claude Code",
    description: "Use Claude subscriptions, Anthropic API keys, or both."
  },
  {
    provider: "OPENCODE",
    name: "OpenCode",
    description: "Use API keys of the model providers you choose."
  },
  {
    provider: "GITHUB",
    name: "GitHub",
    description: "Clone private repositories, push over HTTPS and open pull requests."
  }
] as const satisfies ReadonlyArray<{
  provider: ProviderKind;
  name: string;
  description: string;
}>;
