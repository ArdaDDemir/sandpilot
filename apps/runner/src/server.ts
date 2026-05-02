import Fastify from "fastify";
import type {
  CodexAuthDisconnectRequest,
  CodexAuthDisconnectResponse,
  CodexAuthStartRequest,
  CodexAuthStartResponse,
  CodexAuthStatusRequest,
  CodexAuthStatusResponse,
  RunnerHealthResponse,
  StartTerminalRequest,
  StartTerminalResponse,
  WorkspaceCreateRequest,
  WorkspaceCreateResponse,
  WorkspaceInspectResponse,
  WorkspaceLifecycleRequest,
  WorkspaceLifecycleResponse,
  RpcResult
} from "@sandpilot/shared";
import { CodexAuthManager } from "./provider-auth/codex-auth-manager.js";
import { createDockerWorkspaceClient } from "./workspaces/docker-client.js";
import {
  createWorkspaceLifecycleService,
  type WorkspaceLifecycleService
} from "./workspaces/workspace-lifecycle.js";

type CreateRunnerServerOptions = {
  codexAuthManager?: CodexAuthManager;
  codexCliAvailable?: () => Promise<boolean>;
  runnerVersion?: string;
  secretsRoot?: string;
  workspaceImage?: string;
  workspaceLifecycleService?: WorkspaceLifecycleService;
};

export const createRunnerServer = async (options: CreateRunnerServerOptions = {}) => {
  const codexAuthManager =
    options.codexAuthManager ??
    new CodexAuthManager({
      codexCliAvailable: options.codexCliAvailable,
      secretsRoot: options.secretsRoot ?? ".sandpilot/secrets"
    });
  const server = Fastify({
    logger: true
  });
  const workspaceLifecycleService =
    options.workspaceLifecycleService ??
    createWorkspaceLifecycleService({
      dockerClient: createDockerWorkspaceClient(),
      image: options.workspaceImage ?? "sandpilot-workspace:local"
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

  server.post<{ Body: CodexAuthStartRequest }>(
    "/rpc/codex/auth/start",
    async (request): Promise<RpcResult<CodexAuthStartResponse>> => {
      request.log.info(
        {
          providerAccountId: request.body.providerAccountId,
          rpc: "codex.auth.start",
          userId: request.body.userId
        },
        "runner RPC stub invoked"
      );

      return codexAuthManager.start(request.body);
    }
  );

  server.post<{ Body: CodexAuthStatusRequest }>(
    "/rpc/codex/auth/status",
    async (request): Promise<CodexAuthStatusResponse> => {
      request.log.info(
        {
          providerAccountId: request.body.providerAccountId,
          rpc: "codex.auth.status",
          userId: request.body.userId
        },
        "runner RPC stub invoked"
      );

      return codexAuthManager.status(request.body.userId);
    }
  );

  server.get<{ Querystring: { userId?: string } }>(
    "/rpc/codex/auth/events",
    async (request, reply) => {
      const userId = request.query.userId;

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

      const unsubscribe = codexAuthManager.subscribe(userId, (event) => {
        reply.raw.write("event: codex-auth\n");
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);

        if (event.type === "status" && event.status !== "CONNECTING") {
          reply.raw.end();
        }
      });

      request.raw.on("close", unsubscribe);
    }
  );

  server.post<{ Body: CodexAuthDisconnectRequest }>(
    "/rpc/codex/auth/disconnect",
    async (request): Promise<CodexAuthDisconnectResponse> => {
      request.log.info(
        {
          rpc: "codex.auth.disconnect",
          userId: request.body.userId
        },
        "runner Codex auth disconnect requested"
      );

      return codexAuthManager.disconnect(request.body.userId);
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
        request.body.repoUrl
      );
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

  return server;
};
