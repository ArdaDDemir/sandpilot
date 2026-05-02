import Fastify from "fastify";
import type {
  CodexAuthStartRequest,
  CodexAuthStartResponse,
  CodexAuthStatusRequest,
  CodexAuthStatusResponse,
  RunnerHealthResponse,
  StartTerminalRequest,
  StartTerminalResponse,
  WorkspaceCreateRequest,
  WorkspaceCreateResponse
} from "@sandpilot/shared";

export const createRunnerServer = async () => {
  const server = Fastify({
    logger: true
  });

  server.get("/health", async (): Promise<RunnerHealthResponse> => {
    server.log.info({ rpc: "health" }, "runner health requested");
    return {
      status: "ok",
      service: "runner"
    };
  });

  server.post<{ Body: CodexAuthStartRequest }>(
    "/rpc/codex/auth/start",
    async (request): Promise<CodexAuthStartResponse> => {
      request.log.info(
        {
          providerAccountId: request.body.providerAccountId,
          rpc: "codex.auth.start",
          userId: request.body.userId
        },
        "runner RPC stub invoked"
      );

      return {
        status: "PENDING",
        message: "Codex auth start is not implemented yet"
      };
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

      return {
        status: "NOT_STARTED",
        message: "Codex auth status is not implemented yet"
      };
    }
  );

  server.post<{ Body: WorkspaceCreateRequest }>(
    "/rpc/workspaces/create",
    async (request): Promise<WorkspaceCreateResponse> => {
      request.log.info(
        {
          rpc: "workspaces.create",
          userId: request.body.userId,
          workspaceId: request.body.workspaceId
        },
        "runner RPC stub invoked"
      );

      return {
        status: "STUBBED",
        workspaceId: request.body.workspaceId,
        message: "Workspace creation is not implemented yet"
      };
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
