import { createHash, timingSafeEqual } from "node:crypto";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import { createWebSocketStream } from "ws";
import { validatePreviewInternalPort } from "@sandpilot/shared";
import type {
  AgentChatResponse,
  AgentInputResponse,
  CodexAuthDisconnectResponse,
  CodexAuthStartRequest,
  CodexAuthStartResponse,
  CodexAuthStatusResponse,
  CodexLogin,
  RunnerHealthResponse,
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
  StartTerminalRequest,
  StartTerminalResponse,
  TerminalServerMessage,
  WorkspaceCreateRequest,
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
  WorkspaceDeleteRequest,
  WorkspaceDeleteResponse,
  ListeningPortsRequest,
  ListeningPortsResponse,
  WorkspaceNetworkRequest,
  WorkspaceNetworkResponse,
  WorkspaceNetworkUpdateRequest,
  WorkspacePreviewProxyRequest,
  WorkspacePreviewProxyResponse,
  WorkspacePreviewVerifyRequest,
  WorkspacePreviewVerifyResponse,
  WorkspaceCreateResponse,
  WorkspaceExecRequest,
  WorkspaceExecResponse,
  WorkspaceInspectResponse,
  WorkspaceLifecycleRequest,
  WorkspaceLifecycleResponse,
  WorkspaceWorktreeAddRequest,
  WorkspaceWorktreeAddResponse,
  WorkspaceWorktreeRemoveRequest,
  WorkspaceWorktreeRemoveResponse,
  WorkspaceWorktreesRequest,
  WorkspaceWorktreesResponse,
  RunnerDiagnosticsResponse,
  RpcResult
} from "@sandpilot/shared";
import { createAgentChatReader } from "./agent-chat/agent-chat-reader.js";
import { parseTerminalClientMessage } from "./terminal/client-message.js";
import {
  AgentSessionManager,
  createDockerAgentSessionClient
} from "./agent-sessions/agent-session-manager.js";
import { CodexAuthManager } from "./provider-auth/codex-auth-manager.js";
import { createDockerTerminalClient } from "./terminal/docker-terminal-client.js";
import {
  createTerminalService,
  type TerminalService
} from "./terminal/terminal-service.js";
import { parseAllowedHosts } from "./workspace-network/network-policy.js";
import {
  createWorkspaceNetwork,
  type WorkspaceNetwork
} from "./workspace-network/workspace-network.js";
import { createDockerWorkspaceClient } from "./workspaces/docker-client.js";
import { createDockerWorkspaceFileClient } from "./workspace-files/docker-file-client.js";
import { createDockerWorkspaceGitClient } from "./workspace-git/docker-git-client.js";
import { createDockerWorkspaceExecClient } from "./workspace-exec/docker-exec-client.js";
import {
  createWorkspaceFileService,
  type WorkspaceFileService
} from "./workspace-files/file-service.js";
import {
  createWorkspaceGitService,
  type WorkspaceGitService
} from "./workspace-git/git-service.js";
import {
  createWorkspaceExecService,
  type WorkspaceExecService
} from "./workspace-exec/exec-service.js";
import {
  createContainerPortOpener,
  type OpenContainerPort
} from "./workspace-preview/preview-tunnel.js";
import { createDockerWorkspacePreviewClient } from "./workspace-preview/docker-preview-client.js";
import {
  createWorkspacePreviewService,
  type WorkspacePreviewService
} from "./workspace-preview/preview-service.js";
import {
  createWorkspaceLifecycleService,
  type WorkspaceLifecycleService
} from "./workspaces/workspace-lifecycle.js";
import {
  createRunnerDiagnosticsService,
  type RunnerDiagnosticsService
} from "./diagnostics/diagnostics-service.js";

type CreateRunnerServerOptions = {
  authToken?: string;
  codexAuthManager?: CodexAuthManager;
  agentSessionManager?: AgentSessionManager;
  codexCliAvailable?: () => Promise<boolean>;
  runnerVersion?: string;
  secretsRoot?: string;
  /** See SANDPILOT_WORKSPACE_ALLOWED_HOSTS. Empty means no limit. */
  workspaceAllowedHosts?: string;
  workspaceImage?: string;
  workspaceNetwork?: WorkspaceNetwork;
  workspaceLifecycleService?: WorkspaceLifecycleService;
  terminalService?: TerminalService;
  workspaceFileService?: WorkspaceFileService;
  workspaceExecService?: WorkspaceExecService;
  workspaceGitService?: WorkspaceGitService;
  openContainerPort?: OpenContainerPort;
  workspacePreviewService?: WorkspacePreviewService;
  diagnosticsService?: RunnerDiagnosticsService;
};

// The largest request is a 1 MiB editor file after JSON escaping.
const maxRpcBodyBytes = 8 * 1_048_576;

const digest = (value: string) => createHash("sha256").update(value).digest();

const isAuthorized = (header: string | undefined, token: string) =>
  timingSafeEqual(digest(header ?? ""), digest(`Bearer ${token}`));

export const createRunnerServer = async (options: CreateRunnerServerOptions = {}) => {
  const codexAuthManager =
    options.codexAuthManager ??
    new CodexAuthManager({
      codexCliAvailable: options.codexCliAvailable,
      secretsRoot: options.secretsRoot ?? ".sandpilot/secrets"
    });
  const server = Fastify({
    bodyLimit: maxRpcBodyBytes,
    logger: true
  });
  // This comes before the plugin, because closing does not wait for the hooks after its own.
  server.addHook("preClose", () => agentSessionManager.stopAll());
  await server.register(websocket);

  // Loopback is not a boundary on its own: browsers on the host and, with Docker
  // Desktop, workspace containers can reach it.
  const { authToken } = options;

  if (authToken) {
    server.addHook("onRequest", async (request, reply) => {
      if (
        request.routeOptions.url !== "/health" &&
        !isAuthorized(request.headers.authorization, authToken)
      ) {
        return reply.code(401).send({ error: "Runner token is missing or invalid" });
      }
    });
  }
  const workspaceNetwork =
    options.workspaceNetwork ??
    createWorkspaceNetwork({
      allowedHosts: parseAllowedHosts(options.workspaceAllowedHosts ?? ""),
      log: server.log,
      secretsRoot: options.secretsRoot ?? ".sandpilot/secrets"
    });
  const workspaceExecClient = createDockerWorkspaceExecClient();
  const agentSessionManager =
    options.agentSessionManager ??
    new AgentSessionManager({
      dockerClient: createDockerAgentSessionClient(),
      openModelAccess: workspaceNetwork.openModelAccess,
      readChat: createAgentChatReader(workspaceExecClient),
      secretsRoot: options.secretsRoot ?? ".sandpilot/secrets"
    });
  const workspaceLifecycleService =
    options.workspaceLifecycleService ??
    createWorkspaceLifecycleService({
      dockerClient: createDockerWorkspaceClient(workspaceNetwork),
      image: options.workspaceImage ?? "sandpilot-workspace:local"
    });
  const terminalService =
    options.terminalService ??
    createTerminalService({
      dockerClient: createDockerTerminalClient()
    });
  const workspaceFileService =
    options.workspaceFileService ??
    createWorkspaceFileService({
      dockerClient: createDockerWorkspaceFileClient()
    });
  const workspaceExecService =
    options.workspaceExecService ??
    createWorkspaceExecService({
      dockerClient: workspaceExecClient
    });
  const workspaceGitService =
    options.workspaceGitService ??
    createWorkspaceGitService({
      dockerClient: createDockerWorkspaceGitClient(workspaceNetwork.withGitHubAccess)
    });
  const openContainerPort = options.openContainerPort ?? createContainerPortOpener();
  const workspacePreviewService =
    options.workspacePreviewService ??
    createWorkspacePreviewService({
      dockerClient: createDockerWorkspacePreviewClient()
    });
  const diagnosticsService =
    options.diagnosticsService ??
    createRunnerDiagnosticsService({
      codexCliAvailable: () => codexAuthManager.isCodexCliAvailable(),
      secretsRoot: codexAuthManager.secretsRoot,
      workspaceImage: options.workspaceImage ?? "sandpilot-workspace:local",
      workspaceNetworkStatus: workspaceNetwork.status
    });

  server.addHook("onListen", async () => {
    try {
      await workspaceNetwork.resume();
    } catch (error) {
      server.log.warn({ error }, "failed to connect the network of running workspaces");
    }
  });

  server.get("/health", async (): Promise<RunnerHealthResponse> => {
    server.log.info({ rpc: "health" }, "runner health requested");
    return {
      codexCli: {
        available: await codexAuthManager.isCodexCliAvailable()
      },
      secretsDir: codexAuthManager.secretsRoot,
      status: "ok",
      service: "runner",
      version: options.runnerVersion ?? process.env.npm_package_version ?? "0.0.0"
    };
  });

  server.get("/rpc/diagnostics", async (): Promise<RunnerDiagnosticsResponse> => {
    server.log.info({ rpc: "diagnostics" }, "runner diagnostics requested");
    return diagnosticsService.getDiagnostics();
  });

  server.post<{ Body: CodexAuthStartRequest }>(
    "/rpc/codex/auth/start",
    async (request): Promise<RpcResult<CodexAuthStartResponse>> => {
      request.log.info(
        {
          rpc: "codex.auth.start",
          userId: request.body.userId
        },
        "runner Codex auth start requested"
      );

      return codexAuthManager.start(request.body);
    }
  );

  server.post<{ Body: CodexLogin }>(
    "/rpc/codex/auth/status",
    async (request): Promise<CodexAuthStatusResponse> => {
      request.log.info(
        {
          rpc: "codex.auth.status",
          userId: request.body.userId
        },
        "runner Codex auth status requested"
      );

      return codexAuthManager.status(request.body);
    }
  );

  server.get<{ Querystring: { accountId?: string; userId?: string } }>(
    "/rpc/codex/auth/events",
    async (request, reply) => {
      const { accountId = null, userId } = request.query;

      if (!userId) {
        return reply.code(400).send({
          error: {
            code: "RUNNER_BAD_RESPONSE",
            message: "userId is required"
          }
        });
      }

      request.log.info(
        {
          rpc: "codex.auth.events",
          userId
        },
        "runner Codex auth event stream opened"
      );

      reply.raw.writeHead(200, {
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "Content-Type": "text/event-stream"
      });

      const unsubscribe = codexAuthManager.subscribe({ accountId, userId }, (event) => {
        reply.raw.write("event: codex-auth\n");
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);

        if (event.type === "status" && event.status !== "CONNECTING") {
          setTimeout(() => {
            if (!reply.raw.closed) {
              reply.raw.end();
            }
          }, 1000);
        }
      });

      request.raw.on("close", unsubscribe);
    }
  );

  server.post<{ Body: CodexLogin }>(
    "/rpc/codex/auth/disconnect",
    async (request): Promise<CodexAuthDisconnectResponse> => {
      request.log.info(
        {
          rpc: "codex.auth.disconnect",
          userId: request.body.userId
        },
        "runner Codex auth disconnect requested"
      );

      return codexAuthManager.disconnect(request.body);
    }
  );

  server.post<{ Body: WorkspaceCreateRequest }>(
    "/rpc/workspaces/create",
    async (request): Promise<RpcResult<WorkspaceCreateResponse>> => {
      request.log.info(
        {
          rpc: "workspaces.create",
          workspaceId: request.body.workspaceId
        },
        "runner workspace create requested"
      );

      return workspaceLifecycleService.createWorkspaceContainer(
        request.body.workspaceId,
        request.body.userId,
        request.body.repoUrl,
        request.body.gitAuthHeader,
        request.body.allowedHosts
      );
    }
  );

  server.post<{ Body: WorkspaceNetworkRequest }>(
    "/rpc/workspaces/network",
    { logLevel: "warn" },
    async (request): Promise<RpcResult<WorkspaceNetworkResponse>> =>
      workspaceNetwork.inspect(request.body.containerId)
  );

  server.post<{ Body: WorkspaceNetworkUpdateRequest }>(
    "/rpc/workspaces/network/change",
    async (request): Promise<RpcResult<WorkspaceNetworkResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          rpc: "workspaces.network.change"
        },
        "runner workspace network change requested"
      );

      return workspaceNetwork.change(request.body.containerId, request.body.allowedHosts);
    }
  );

  server.post<{ Body: WorkspaceLifecycleRequest }>(
    "/rpc/workspaces/start",
    async (request): Promise<RpcResult<WorkspaceLifecycleResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          rpc: "workspaces.start"
        },
        "runner workspace start requested"
      );

      return workspaceLifecycleService.startWorkspaceContainer(
        request.body.containerId
      );
    }
  );

  server.post<{ Body: WorkspaceDeleteRequest }>(
    "/rpc/workspaces/delete",
    async (request): Promise<RpcResult<WorkspaceDeleteResponse>> => {
      request.log.info(
        {
          removeVolume: request.body.removeVolume ?? true,
          rpc: "workspaces.delete",
          workspaceId: request.body.workspaceId
        },
        "runner workspace delete requested"
      );

      return workspaceLifecycleService.deleteWorkspace(
        request.body.workspaceId,
        request.body.volumeName,
        request.body.removeVolume ?? true
      );
    }
  );

  server.post<{ Body: WorkspaceLifecycleRequest }>(
    "/rpc/workspaces/stop",
    async (request): Promise<RpcResult<WorkspaceLifecycleResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          rpc: "workspaces.stop"
        },
        "runner workspace stop requested"
      );

      return workspaceLifecycleService.stopWorkspaceContainer(
        request.body.containerId
      );
    }
  );

  server.post<{ Body: WorkspaceLifecycleRequest }>(
    "/rpc/workspaces/inspect",
    async (request): Promise<RpcResult<WorkspaceInspectResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          rpc: "workspaces.inspect"
        },
        "runner workspace inspect requested"
      );

      return workspaceLifecycleService.inspectWorkspaceContainer(
        request.body.containerId
      );
    }
  );

  server.post<{ Body: RunnerCodexSessionStartRequest }>(
    "/rpc/agent-sessions/codex/start",
    async (request): Promise<RpcResult<RunnerAgentSessionStartResponse>> => {
      request.log.info(
        {
          agentSessionId: request.body.agentSessionId,
          rpc: "agent-sessions.codex.start",
          workspaceId: request.body.workspaceId
        },
        "runner Codex agent session start requested"
      );

      return agentSessionManager.startCodex(request.body);
    }
  );

  server.post<{ Body: RunnerCodexWorkspaceDiagnosticsRequest }>(
    "/rpc/agent-sessions/codex/diagnostics",
    async (
      request
    ): Promise<RpcResult<RunnerCodexWorkspaceDiagnosticsResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          rpc: "agent-sessions.codex.diagnostics"
        },
        "runner Codex workspace diagnostics requested"
      );

      return agentSessionManager.diagnostics(request.body);
    }
  );

  server.post<{ Body: RunnerAgentSessionStartRequest }>(
    "/rpc/agent-sessions/start",
    async (request): Promise<RpcResult<RunnerAgentSessionStartResponse>> => {
      request.log.info(
        {
          agentSessionId: request.body.agentSessionId,
          provider: request.body.provider,
          rpc: "agent-sessions.start",
          workspaceId: request.body.workspaceId
        },
        "runner agent session start requested"
      );

      return agentSessionManager.start(request.body);
    }
  );

  server.post<{ Body: RunnerAgentSessionStopRequest }>(
    "/rpc/agent-sessions/stop",
    async (request): Promise<RunnerAgentSessionStopResponse> => {
      request.log.info(
        {
          agentSessionId: request.body.agentSessionId,
          rpc: "agent-sessions.stop"
        },
        "runner agent session stop requested"
      );

      return agentSessionManager.stop(request.body.agentSessionId);
    }
  );

  server.post<{ Body: RunnerAgentSessionStatusRequest }>(
    "/rpc/agent-sessions/status",
    async (request): Promise<RunnerAgentSessionStatusResponse> => {
      request.log.info(
        {
          agentSessionId: request.body.agentSessionId,
          rpc: "agent-sessions.status"
        },
        "runner agent session status requested"
      );

      return agentSessionManager.status(request.body.agentSessionId);
    }
  );

  // A browser asks for these again and again, so successful requests are not logged.
  server.post<{ Body: RunnerAgentActivitiesRequest }>(
    "/rpc/agent-sessions/activities",
    { logLevel: "warn" },
    async (request): Promise<RunnerAgentActivitiesResponse> =>
      agentSessionManager.activities(request.body.workspaceId)
  );

  server.post<{ Body: RunnerAgentChatRequest }>(
    "/rpc/agent-sessions/chat",
    { logLevel: "warn" },
    async (request): Promise<RpcResult<AgentChatResponse>> =>
      agentSessionManager.chat(request.body)
  );

  server.post<{ Body: RunnerAgentPromptRequest }>(
    "/rpc/agent-sessions/prompt",
    async (request): Promise<RpcResult<AgentInputResponse>> => {
      request.log.info(
        {
          agentSessionId: request.body.agentSessionId,
          rpc: "agent-sessions.prompt"
        },
        "runner agent prompt requested"
      );

      return agentSessionManager.prompt(request.body);
    }
  );

  server.post<{ Body: RunnerAgentAnswerRequest }>(
    "/rpc/agent-sessions/answer",
    async (request): Promise<RpcResult<AgentInputResponse>> => {
      request.log.info(
        {
          agentSessionId: request.body.agentSessionId,
          rpc: "agent-sessions.answer"
        },
        "runner agent answer requested"
      );

      return agentSessionManager.answer(request.body);
    }
  );

  server.get("/rpc/agent-sessions/notices", { websocket: true }, (socket) => {
    const unsubscribe = agentSessionManager.onNotice((notice) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify(notice));
      }
    });

    socket.on("close", unsubscribe);
  });

  server.get<{ Querystring: { agentSessionId?: string } }>(
    "/rpc/agent-sessions/stream",
    {
      websocket: true
    },
    (socket, request) => {
      const agentSessionId = request.query.agentSessionId;

      if (!agentSessionId) {
        socket.close(1008, "agentSessionId is required");
        return;
      }

      const send = (message: TerminalServerMessage) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(message));
        }
      };
      const unsubscribe = agentSessionManager.subscribe(agentSessionId, send);

      socket.on("message", (rawMessage) => {
        const message = parseTerminalClientMessage(rawMessage.toString());

        if (!message) {
          send({
            type: "error",
            message: "Invalid agent session message"
          });
          return;
        }

        if (message.type === "input") {
          agentSessionManager.write(agentSessionId, message.data);
          return;
        }

        if (message.type === "resize") {
          agentSessionManager.resize(agentSessionId, message.cols, message.rows);
        }
      });

      socket.on("close", unsubscribe);
    }
  );

  server.post<{ Body: StartTerminalRequest }>(
    "/rpc/workspaces/start-terminal",
    async (request): Promise<StartTerminalResponse> => {
      request.log.info(
        {
          agentSessionId: request.body.agentSessionId,
          rpc: "workspaces.start-terminal",
          workspaceId: request.body.workspaceId
        },
        "runner RPC stub invoked"
      );

      return {
        status: "STUBBED",
        terminalId: "stub-terminal",
        message: "Terminal startup is not implemented yet"
      };
    }
  );

  server.post<{ Body: WorkspaceFilesListRequest }>(
    "/rpc/workspaces/files/list",
    async (request): Promise<RpcResult<WorkspaceFilesListResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          path: request.body.path,
          rpc: "workspaces.files.list"
        },
        "runner workspace file list requested"
      );

      return workspaceFileService.listFiles(
        request.body.containerId,
        request.body.path
      );
    }
  );

  server.post<{ Body: WorkspaceFileReadRequest }>(
    "/rpc/workspaces/files/read",
    async (request): Promise<RpcResult<WorkspaceFileReadResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          path: request.body.path,
          rpc: "workspaces.files.read"
        },
        "runner workspace file read requested"
      );

      return workspaceFileService.readFile(
        request.body.containerId,
        request.body.path
      );
    }
  );

  server.post<{ Body: WorkspaceFileWriteRequest }>(
    "/rpc/workspaces/files/write",
    async (request): Promise<RpcResult<WorkspaceFileWriteResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          path: request.body.path,
          rpc: "workspaces.files.write"
        },
        "runner workspace file write requested"
      );

      return workspaceFileService.writeFile(
        request.body.containerId,
        request.body.path,
        request.body.content
      );
    }
  );

  server.post<{ Body: WorkspaceExecRequest }>(
    "/rpc/workspaces/exec",
    async (request): Promise<RpcResult<WorkspaceExecResponse>> => {
      request.log.info(
        {
          argv0: request.body.argv[0],
          containerId: request.body.containerId,
          rpc: "workspaces.exec"
        },
        "runner workspace exec requested"
      );

      return workspaceExecService.execCommand(
        request.body.containerId,
        request.body.argv
      );
    }
  );

  server.post<{ Body: WorkspaceGitStatusRequest }>(
    "/rpc/workspaces/git/status",
    async (request): Promise<RpcResult<WorkspaceGitStatusResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          rpc: "workspaces.git.status"
        },
        "runner workspace git status requested"
      );

      return workspaceGitService.status(request.body);
    }
  );

  server.post<{ Body: WorkspaceGitDiffRequest }>(
    "/rpc/workspaces/git/diff",
    async (request): Promise<RpcResult<WorkspaceGitDiffResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          path: request.body.path,
          rpc: "workspaces.git.diff"
        },
        "runner workspace git diff requested"
      );

      return workspaceGitService.diff(request.body, request.body.path);
    }
  );

  server.post<{ Body: WorkspaceGitStageRequest }>(
    "/rpc/workspaces/git/stage",
    async (request): Promise<RpcResult<WorkspaceGitStageResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          pathCount: request.body.paths.length,
          rpc: "workspaces.git.stage"
        },
        "runner workspace git stage requested"
      );

      return workspaceGitService.stage(
        request.body,
        request.body.paths
      );
    }
  );

  server.post<{ Body: WorkspaceGitUnstageRequest }>(
    "/rpc/workspaces/git/unstage",
    async (request): Promise<RpcResult<WorkspaceGitUnstageResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          pathCount: request.body.paths.length,
          rpc: "workspaces.git.unstage"
        },
        "runner workspace git unstage requested"
      );

      return workspaceGitService.unstage(
        request.body,
        request.body.paths
      );
    }
  );

  server.post<{ Body: WorkspaceGitCommitRequest }>(
    "/rpc/workspaces/git/commit",
    async (request): Promise<RpcResult<WorkspaceGitCommitResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          rpc: "workspaces.git.commit"
        },
        "runner workspace git commit requested"
      );

      return workspaceGitService.commit(
        request.body,
        request.body.message
      );
    }
  );

  server.post<{ Body: WorkspaceGitPushRequest }>(
    "/rpc/workspaces/git/push",
    async (request): Promise<RpcResult<WorkspaceGitPushResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          rpc: "workspaces.git.push"
        },
        "runner workspace git push requested"
      );

      return workspaceGitService.push(
        request.body,
        request.body.remote,
        request.body.branch,
        request.body.gitAuthHeader
      );
    }
  );

  server.post<{ Body: WorkspaceGitBranchesRequest }>(
    "/rpc/workspaces/git/branches",
    async (request): Promise<RpcResult<WorkspaceGitBranchesResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          rpc: "workspaces.git.branches"
        },
        "runner workspace git branches requested"
      );

      return workspaceGitService.branches(request.body);
    }
  );

  server.post<{ Body: WorkspaceGitSwitchRequest }>(
    "/rpc/workspaces/git/switch",
    async (request): Promise<RpcResult<WorkspaceGitSwitchResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          create: request.body.create,
          rpc: "workspaces.git.switch"
        },
        "runner workspace git switch requested"
      );

      return workspaceGitService.switchBranch(
        request.body,
        request.body.branch,
        request.body.create === true
      );
    }
  );

  server.post<{ Body: WorkspaceWorktreesRequest }>(
    "/rpc/workspaces/git/worktrees",
    async (request): Promise<RpcResult<WorkspaceWorktreesResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          rpc: "workspaces.git.worktrees"
        },
        "runner workspace git worktrees requested"
      );

      return workspaceGitService.worktrees(request.body.containerId);
    }
  );

  server.post<{ Body: WorkspaceWorktreeAddRequest }>(
    "/rpc/workspaces/git/worktrees/add",
    async (request): Promise<RpcResult<WorkspaceWorktreeAddResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          rpc: "workspaces.git.worktrees.add"
        },
        "runner workspace git worktree add requested"
      );

      return workspaceGitService.addWorktree(request.body);
    }
  );

  server.post<{ Body: WorkspaceWorktreeRemoveRequest }>(
    "/rpc/workspaces/git/worktrees/remove",
    async (request): Promise<RpcResult<WorkspaceWorktreeRemoveResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          force: request.body.force === true,
          rpc: "workspaces.git.worktrees.remove"
        },
        "runner workspace git worktree remove requested"
      );

      const { containerId, worktree } = request.body;

      return agentSessionManager.isWorkingIn(containerId, worktree)
        ? {
            error: {
              code: "AGENT_SESSION_ALREADY_RUNNING",
              message: "An agent works in this folder. Stop it first."
            }
          }
        : workspaceGitService.removeWorktree({
            containerId,
            force: request.body.force === true,
            worktree
          });
    }
  );

  // The dashboard asks every few seconds, so these requests are not logged.
  server.post<{ Body: ListeningPortsRequest }>(
    "/rpc/workspaces/preview/ports",
    { logLevel: "warn" },
    async (request): Promise<RpcResult<ListeningPortsResponse>> =>
      workspacePreviewService.listPorts(request.body.containerId)
  );

  server.post<{ Body: WorkspacePreviewVerifyRequest }>(
    "/rpc/workspaces/preview/verify",
    async (request): Promise<RpcResult<WorkspacePreviewVerifyResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          internalPort: request.body.internalPort,
          rpc: "workspaces.preview.verify"
        },
        "runner workspace preview port verify requested"
      );

      return workspacePreviewService.verifyPort(
        request.body.containerId,
        request.body.internalPort
      );
    }
  );

  server.get<{ Querystring: { containerId?: string; internalPort?: string } }>(
    "/rpc/workspaces/preview/tunnel",
    {
      websocket: true
    },
    async (socket, request) => {
      const { containerId } = request.query;
      const port = validatePreviewInternalPort(Number(request.query.internalPort));

      if (!containerId || !port.ok) {
        socket.close(1008, "containerId and internalPort are required");
        return;
      }

      const client = createWebSocketStream(socket);
      // The stream also closes, and the browser sees the failed request.
      client.on("error", () => client.destroy());

      try {
        await openContainerPort(client, {
          containerId,
          internalPort: port.internalPort
        });
      } catch (error) {
        request.log.warn({ error, containerId }, "preview tunnel failed");
        client.destroy();
      }
    }
  );

  server.post<{ Body: WorkspacePreviewProxyRequest }>(
    "/rpc/workspaces/preview/proxy",
    async (request): Promise<RpcResult<WorkspacePreviewProxyResponse>> => {
      request.log.info(
        {
          containerId: request.body.containerId,
          internalPort: request.body.internalPort,
          path: request.body.path,
          rpc: "workspaces.preview.proxy"
        },
        "runner workspace preview proxy requested"
      );

      return workspacePreviewService.fetchPreview(
        request.body.containerId,
        request.body.internalPort,
        request.body.path
      );
    }
  );

  server.get<{ Querystring: { containerId?: string } }>(
    "/rpc/workspaces/terminal",
    {
      websocket: true
    },
    (socket, request) => {
      const containerId = request.query.containerId;

      if (!containerId) {
        socket.close(1008, "containerId is required");
        return;
      }

      let terminalSession:
        | Awaited<ReturnType<TerminalService["openTerminal"]>>
        | null = null;
      const send = (message: TerminalServerMessage) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(message));
        }
      };

      terminalService
        .openTerminal({
          containerId,
          onClose() {
            send({
              type: "disconnected",
              message: "Terminal session closed"
            });
            socket.close();
          },
          onData(data) {
            send({
              type: "output",
              data
            });
          }
        })
        .then((session) => {
          // The browser can leave while Docker is still opening the shell.
          if (socket.readyState !== socket.OPEN) {
            session.close();
            return;
          }

          terminalSession = session;
          send({
            type: "connected"
          });
        })
        .catch((error: unknown) => {
          request.log.error(
            {
              containerId,
              error
            },
            "failed to open workspace terminal"
          );
          send({
            type: "error",
            message:
              error instanceof Error
                ? error.message
                : "Failed to open terminal session"
          });
          socket.close(1011, "Failed to open terminal session");
        });

      socket.on("message", (rawMessage) => {
        if (!terminalSession) {
          return;
        }

        const message = parseTerminalClientMessage(rawMessage.toString());

        if (!message) {
          send({
            type: "error",
            message: "Invalid terminal message"
          });
          return;
        }

        if (message.type === "input") {
          terminalSession.write(message.data);
          return;
        }

        if (message.type === "resize") {
          terminalSession.resize(message.cols, message.rows);
        }
      });

      socket.on("close", () => {
        terminalSession?.close();
      });
    }
  );

  return server;
};
