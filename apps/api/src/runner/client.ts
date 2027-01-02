import type {
  AgentChatResponse,
  AgentInputResponse,
  CodexAuthDisconnectResponse,
  CodexAuthEvent,
  CodexAuthStartRequest,
  CodexAuthStartResponse,
  CodexAuthStatusResponse,
  CodexLogin,
  RunnerHealthResponse,
  RunnerDiagnosticsResponse,
  RunnerAgentActivitiesRequest,
  RunnerAgentActivitiesResponse,
  RunnerAgentAnswerRequest,
  RunnerAgentChatRequest,
  RunnerAgentPromptRequest,
  RunnerAgentSessionStopRequest,
  RunnerAgentSessionStopResponse,
  RunnerAgentSessionStatusRequest,
  RunnerAgentSessionStatusResponse,
  RunnerAgentSessionStartRequest,
  RunnerAgentSessionStartResponse,
  RunnerCodexSessionStartRequest,
  RunnerCodexWorkspaceDiagnosticsRequest,
  RunnerCodexWorkspaceDiagnosticsResponse,
  RpcResult,
  WorkspaceCreateRequest,
  WorkspaceCreateResponse,
  WorkspaceDeleteRequest,
  WorkspaceDeleteResponse,
  WorkspaceExecRequest,
  WorkspaceExecResponse,
  WorkspaceFileReadRequest,
  WorkspaceFileReadResponse,
  WorkspaceFilesListRequest,
  WorkspaceFilesListResponse,
  WorkspaceFileWriteRequest,
  WorkspaceFileWriteResponse,
  WorkspaceGitBranchesRequest,
  WorkspaceGitBranchesResponse,
  WorkspaceGitDiffRequest,
  WorkspaceGitDiffResponse,
  WorkspaceGitCommitRequest,
  WorkspaceGitCommitResponse,
  WorkspaceGitPushRequest,
  WorkspaceGitPushResponse,
  WorkspaceGitStageRequest,
  WorkspaceGitStageResponse,
  WorkspaceGitStatusRequest,
  WorkspaceGitStatusResponse,
  WorkspaceGitSwitchRequest,
  WorkspaceGitSwitchResponse,
  WorkspaceGitUnstageRequest,
  WorkspaceGitUnstageResponse,
  ListeningPortsRequest,
  ListeningPortsResponse,
  WorkspaceNetworkRequest,
  WorkspaceNetworkResponse,
  WorkspaceNetworkUpdateRequest,
  WorkspacePreviewProxyRequest,
  WorkspacePreviewProxyResponse,
  WorkspacePreviewVerifyRequest,
  WorkspacePreviewVerifyResponse,
  WorkspaceInspectResponse,
  WorkspaceLifecycleRequest,
  WorkspaceLifecycleResponse,
  WorkspaceWorktreeAddRequest,
  WorkspaceWorktreeAddResponse,
  WorkspaceWorktreeRemoveRequest,
  WorkspaceWorktreeRemoveResponse,
  WorkspaceWorktreesRequest,
  WorkspaceWorktreesResponse
} from "@sandpilot/shared";

export type RunnerClient = {
  getHealth(): Promise<RpcResult<RunnerHealthResponse>>;
  getDiagnostics?(): Promise<RpcResult<RunnerDiagnosticsResponse>>;
  startCodexAuth?(
    request: CodexAuthStartRequest
  ): Promise<RpcResult<CodexAuthStartResponse>>;
  getCodexAuthStatus?(
    request: CodexLogin
  ): Promise<RpcResult<CodexAuthStatusResponse>>;
  disconnectCodexAuth?(
    request: CodexLogin
  ): Promise<RpcResult<CodexAuthDisconnectResponse>>;
  streamCodexAuthEvents?(
    login: CodexLogin,
    onEvent: (event: CodexAuthEvent) => void,
    signal?: AbortSignal
  ): Promise<RpcResult<{ ok: true }>>;
  changeWorkspaceNetwork?(
    request: WorkspaceNetworkUpdateRequest
  ): Promise<RpcResult<WorkspaceNetworkResponse>>;
  getWorkspaceNetwork?(
    request: WorkspaceNetworkRequest
  ): Promise<RpcResult<WorkspaceNetworkResponse>>;
  createWorkspace?(
    request: WorkspaceCreateRequest
  ): Promise<RpcResult<WorkspaceCreateResponse>>;
  deleteWorkspace?(
    request: WorkspaceDeleteRequest
  ): Promise<RpcResult<WorkspaceDeleteResponse>>;
  inspectWorkspace?(
    request: WorkspaceLifecycleRequest
  ): Promise<RpcResult<WorkspaceInspectResponse>>;
  startWorkspace?(
    request: WorkspaceLifecycleRequest
  ): Promise<RpcResult<WorkspaceLifecycleResponse>>;
  stopWorkspace?(
    request: WorkspaceLifecycleRequest
  ): Promise<RpcResult<WorkspaceLifecycleResponse>>;
  startCodexSession?(
    request: RunnerCodexSessionStartRequest
  ): Promise<RpcResult<RunnerAgentSessionStartResponse>>;
  getCodexWorkspaceDiagnostics?(
    request: RunnerCodexWorkspaceDiagnosticsRequest
  ): Promise<RpcResult<RunnerCodexWorkspaceDiagnosticsResponse>>;
  startAgentSession?(
    request: RunnerAgentSessionStartRequest
  ): Promise<RpcResult<RunnerAgentSessionStartResponse>>;
  stopAgentSession?(
    request: RunnerAgentSessionStopRequest
  ): Promise<RpcResult<RunnerAgentSessionStopResponse>>;
  getAgentSessionStatus?(
    request: RunnerAgentSessionStatusRequest
  ): Promise<RpcResult<RunnerAgentSessionStatusResponse>>;
  getAgentActivities?(
    request: RunnerAgentActivitiesRequest
  ): Promise<RpcResult<RunnerAgentActivitiesResponse>>;
  readAgentChat?(request: RunnerAgentChatRequest): Promise<RpcResult<AgentChatResponse>>;
  sendAgentPrompt?(
    request: RunnerAgentPromptRequest
  ): Promise<RpcResult<AgentInputResponse>>;
  answerAgent?(request: RunnerAgentAnswerRequest): Promise<RpcResult<AgentInputResponse>>;
  listWorkspaceFiles?(
    request: WorkspaceFilesListRequest
  ): Promise<RpcResult<WorkspaceFilesListResponse>>;
  readWorkspaceFile?(
    request: WorkspaceFileReadRequest
  ): Promise<RpcResult<WorkspaceFileReadResponse>>;
  writeWorkspaceFile?(
    request: WorkspaceFileWriteRequest
  ): Promise<RpcResult<WorkspaceFileWriteResponse>>;
  execWorkspaceCommand?(
    request: WorkspaceExecRequest
  ): Promise<RpcResult<WorkspaceExecResponse>>;
  getWorkspaceGitStatus?(
    request: WorkspaceGitStatusRequest
  ): Promise<RpcResult<WorkspaceGitStatusResponse>>;
  getWorkspaceGitDiff?(
    request: WorkspaceGitDiffRequest
  ): Promise<RpcResult<WorkspaceGitDiffResponse>>;
  getWorkspaceGitBranches?(
    request: WorkspaceGitBranchesRequest
  ): Promise<RpcResult<WorkspaceGitBranchesResponse>>;
  switchWorkspaceGitBranch?(
    request: WorkspaceGitSwitchRequest
  ): Promise<RpcResult<WorkspaceGitSwitchResponse>>;
  stageWorkspaceGit?(
    request: WorkspaceGitStageRequest
  ): Promise<RpcResult<WorkspaceGitStageResponse>>;
  unstageWorkspaceGit?(
    request: WorkspaceGitUnstageRequest
  ): Promise<RpcResult<WorkspaceGitUnstageResponse>>;
  commitWorkspaceGit?(
    request: WorkspaceGitCommitRequest
  ): Promise<RpcResult<WorkspaceGitCommitResponse>>;
  pushWorkspaceGit?(
    request: WorkspaceGitPushRequest
  ): Promise<RpcResult<WorkspaceGitPushResponse>>;
  listWorkspaceWorktrees?(
    request: WorkspaceWorktreesRequest
  ): Promise<RpcResult<WorkspaceWorktreesResponse>>;
  addWorkspaceWorktree?(
    request: WorkspaceWorktreeAddRequest
  ): Promise<RpcResult<WorkspaceWorktreeAddResponse>>;
  removeWorkspaceWorktree?(
    request: WorkspaceWorktreeRemoveRequest
  ): Promise<RpcResult<WorkspaceWorktreeRemoveResponse>>;
  listWorkspacePorts?(
    request: ListeningPortsRequest
  ): Promise<RpcResult<ListeningPortsResponse>>;
  verifyWorkspacePreviewPort?(
    request: WorkspacePreviewVerifyRequest
  ): Promise<RpcResult<WorkspacePreviewVerifyResponse>>;
  proxyWorkspacePreview?(
    request: WorkspacePreviewProxyRequest
  ): Promise<RpcResult<WorkspacePreviewProxyResponse>>;
};

export const runnerAuthHeaders = (
  runnerToken: string | undefined
): Record<string, string> =>
  runnerToken ? { Authorization: `Bearer ${runnerToken}` } : {};

export const createRunnerClient = (
  runnerUrl: string,
  runnerToken?: string
): RunnerClient => {
  const baseUrl = runnerUrl.replace(/\/+$/, "");
  const authHeaders = runnerAuthHeaders(runnerToken);

  const postJson = async <TResponse>(
    path: string,
    payload: unknown
  ): Promise<RpcResult<TResponse>> => {
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        body: JSON.stringify(payload),
        headers: {
          ...authHeaders,
          Accept: "application/json",
          "Content-Type": "application/json"
        },
        method: "POST"
      });

      if (!response.ok) {
        return {
          error: {
            code: "RUNNER_UNAVAILABLE",
            message:
              response.status === 401
                ? "Runner rejected the API token. AUTH_SECRET (or RUNNER_TOKEN) must match on the API and the runner."
                : `Runner RPC ${path} returned HTTP ${response.status}`
          }
        };
      }

      return (await response.json()) as RpcResult<TResponse>;
    } catch (error) {
      return {
        error: {
          code: "RUNNER_UNAVAILABLE",
          message: error instanceof Error ? error.message : "Runner is unavailable"
        }
      };
    }
  };

  const getHealth = async (): Promise<RpcResult<RunnerHealthResponse>> => {
    try {
      const response = await fetch(`${baseUrl}/health`, {
        headers: {
          ...authHeaders,
          Accept: "application/json"
        }
      });

      if (!response.ok) {
        return {
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: `Runner health returned HTTP ${response.status}`
          }
        };
      }

      const body = (await response.json()) as Partial<RunnerHealthResponse>;

      if (
        body.status !== "ok" ||
        body.service !== "runner" ||
        typeof body.codexCli?.available !== "boolean" ||
        typeof body.secretsDir !== "string" ||
        typeof body.version !== "string"
      ) {
        return {
          error: {
            code: "RUNNER_BAD_RESPONSE",
            message: "Runner returned an invalid health response"
          }
        };
      }

      return {
        codexCli: {
          available: body.codexCli.available
        },
        secretsDir: body.secretsDir,
        status: "ok",
        service: "runner",
        version: body.version
      };
    } catch (error) {
      return {
        error: {
          code: "RUNNER_UNAVAILABLE",
          message: error instanceof Error ? error.message : "Runner is unavailable"
        }
      };
    }
  };

  const getDiagnostics = async (): Promise<RpcResult<RunnerDiagnosticsResponse>> => {
    try {
      const response = await fetch(`${baseUrl}/rpc/diagnostics`, {
        headers: {
          ...authHeaders,
          Accept: "application/json"
        }
      });

      if (!response.ok) {
        return {
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: `Runner diagnostics returned HTTP ${response.status}`
          }
        };
      }

      const body = (await response.json()) as Partial<RunnerDiagnosticsResponse>;

      if (
        body.service !== "runner" ||
        typeof body.checkedAt !== "string" ||
        !Array.isArray(body.checks)
      ) {
        return {
          error: {
            code: "RUNNER_BAD_RESPONSE",
            message: "Runner returned an invalid diagnostics response"
          }
        };
      }

      return body as RunnerDiagnosticsResponse;
    } catch (error) {
      return {
        error: {
          code: "RUNNER_UNAVAILABLE",
          message: error instanceof Error ? error.message : "Runner is unavailable"
        }
      };
    }
  };

  return {
    async disconnectCodexAuth(request) {
      return postJson<CodexAuthDisconnectResponse>(
        "/rpc/codex/auth/disconnect",
        request
      );
    },
    getDiagnostics,
    async changeWorkspaceNetwork(request) {
      return postJson<WorkspaceNetworkResponse>("/rpc/workspaces/network/change", request);
    },
    async getWorkspaceNetwork(request) {
      return postJson<WorkspaceNetworkResponse>("/rpc/workspaces/network", request);
    },
    async createWorkspace(request) {
      return postJson<WorkspaceCreateResponse>("/rpc/workspaces/create", request);
    },
    async deleteWorkspace(request) {
      return postJson<WorkspaceDeleteResponse>("/rpc/workspaces/delete", request);
    },
    getHealth,
    async inspectWorkspace(request) {
      return postJson<WorkspaceInspectResponse>("/rpc/workspaces/inspect", request);
    },
    async listWorkspaceFiles(request) {
      return postJson<WorkspaceFilesListResponse>(
        "/rpc/workspaces/files/list",
        request
      );
    },
    async readWorkspaceFile(request) {
      return postJson<WorkspaceFileReadResponse>(
        "/rpc/workspaces/files/read",
        request
      );
    },
    async startCodexAuth(request) {
      return postJson<CodexAuthStartResponse>("/rpc/codex/auth/start", request);
    },
    async getCodexAuthStatus(request) {
      return postJson<CodexAuthStatusResponse>("/rpc/codex/auth/status", request);
    },
    async startCodexSession(request) {
      return postJson<RunnerAgentSessionStartResponse>(
        "/rpc/agent-sessions/codex/start",
        request
      );
    },
    async getCodexWorkspaceDiagnostics(request) {
      return postJson<RunnerCodexWorkspaceDiagnosticsResponse>(
        "/rpc/agent-sessions/codex/diagnostics",
        request
      );
    },
    async startAgentSession(request) {
      return postJson<RunnerAgentSessionStartResponse>(
        "/rpc/agent-sessions/start",
        request
      );
    },
    async stopAgentSession(request) {
      return postJson<RunnerAgentSessionStopResponse>(
        "/rpc/agent-sessions/stop",
        request
      );
    },
    async getAgentSessionStatus(request) {
      return postJson<RunnerAgentSessionStatusResponse>(
        "/rpc/agent-sessions/status",
        request
      );
    },
    async getAgentActivities(request) {
      return postJson<RunnerAgentActivitiesResponse>(
        "/rpc/agent-sessions/activities",
        request
      );
    },
    async readAgentChat(request) {
      return postJson<AgentChatResponse>("/rpc/agent-sessions/chat", request);
    },
    async sendAgentPrompt(request) {
      return postJson<AgentInputResponse>("/rpc/agent-sessions/prompt", request);
    },
    async answerAgent(request) {
      return postJson<AgentInputResponse>("/rpc/agent-sessions/answer", request);
    },
    async startWorkspace(request) {
      return postJson<WorkspaceLifecycleResponse>("/rpc/workspaces/start", request);
    },
    async stopWorkspace(request) {
      return postJson<WorkspaceLifecycleResponse>("/rpc/workspaces/stop", request);
    },
    async writeWorkspaceFile(request) {
      return postJson<WorkspaceFileWriteResponse>(
        "/rpc/workspaces/files/write",
        request
      );
    },
    async execWorkspaceCommand(request) {
      return postJson<WorkspaceExecResponse>("/rpc/workspaces/exec", request);
    },
    async getWorkspaceGitStatus(request) {
      return postJson<WorkspaceGitStatusResponse>(
        "/rpc/workspaces/git/status",
        request
      );
    },
    async getWorkspaceGitDiff(request) {
      return postJson<WorkspaceGitDiffResponse>(
        "/rpc/workspaces/git/diff",
        request
      );
    },
    async getWorkspaceGitBranches(request) {
      return postJson<WorkspaceGitBranchesResponse>(
        "/rpc/workspaces/git/branches",
        request
      );
    },
    async switchWorkspaceGitBranch(request) {
      return postJson<WorkspaceGitSwitchResponse>(
        "/rpc/workspaces/git/switch",
        request
      );
    },
    async stageWorkspaceGit(request) {
      return postJson<WorkspaceGitStageResponse>(
        "/rpc/workspaces/git/stage",
        request
      );
    },
    async unstageWorkspaceGit(request) {
      return postJson<WorkspaceGitUnstageResponse>(
        "/rpc/workspaces/git/unstage",
        request
      );
    },
    async commitWorkspaceGit(request) {
      return postJson<WorkspaceGitCommitResponse>(
        "/rpc/workspaces/git/commit",
        request
      );
    },
    async pushWorkspaceGit(request) {
      return postJson<WorkspaceGitPushResponse>(
        "/rpc/workspaces/git/push",
        request
      );
    },
    async listWorkspaceWorktrees(request) {
      return postJson<WorkspaceWorktreesResponse>(
        "/rpc/workspaces/git/worktrees",
        request
      );
    },
    async addWorkspaceWorktree(request) {
      return postJson<WorkspaceWorktreeAddResponse>(
        "/rpc/workspaces/git/worktrees/add",
        request
      );
    },
    async removeWorkspaceWorktree(request) {
      return postJson<WorkspaceWorktreeRemoveResponse>(
        "/rpc/workspaces/git/worktrees/remove",
        request
      );
    },
    async listWorkspacePorts(request) {
      return postJson<ListeningPortsResponse>("/rpc/workspaces/preview/ports", request);
    },
    async verifyWorkspacePreviewPort(request) {
      return postJson<WorkspacePreviewVerifyResponse>(
        "/rpc/workspaces/preview/verify",
        request
      );
    },
    async proxyWorkspacePreview(request) {
      return postJson<WorkspacePreviewProxyResponse>(
        "/rpc/workspaces/preview/proxy",
        request
      );
    },
    async streamCodexAuthEvents({ accountId, userId }, onEvent, signal) {
      const query = new URLSearchParams({ userId, ...(accountId ? { accountId } : {}) });

      try {
        const response = await fetch(
          `${baseUrl}/rpc/codex/auth/events?${query}`,
          {
            headers: {
              ...authHeaders,
              Accept: "text/event-stream"
            },
            signal
          }
        );

        if (!response.ok || !response.body) {
          return {
            error: {
              code: "RUNNER_UNAVAILABLE",
              message: `Runner event stream returned HTTP ${response.status}`
            }
          };
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();

          if (done) {
            break;
          }

          buffer += decoder.decode(value, { stream: true });
          const chunks = buffer.split("\n\n");
          buffer = chunks.pop() ?? "";

          for (const chunk of chunks) {
            const dataLine = chunk
              .split("\n")
              .find((line) => line.startsWith("data: "));

            if (dataLine) {
              onEvent(JSON.parse(dataLine.slice("data: ".length)) as CodexAuthEvent);
            }
          }
        }

        return {
          ok: true
        };
      } catch (error) {
        if (signal?.aborted) {
          return {
            ok: true
          };
        }

        return {
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: error instanceof Error ? error.message : "Runner is unavailable"
          }
        };
      }
    }
  };
};
