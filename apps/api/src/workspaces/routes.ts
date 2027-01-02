import type { SessionCookieOptions } from "../auth/session.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import WebSocket from "ws";
import type {
  TerminalServerMessage,
  WorkspaceDeleteApiResponse,
  WorkspaceCard,
  WorkspaceExecResponse,
  WorkspaceResponse,
  WorkspacesResponse
} from "@sandpilot/shared";
import {
  validateAllowedHosts,
  validateWorkspaceExecArgv,
  validateWorkspaceRepoUrl
} from "@sandpilot/shared";
import { recordAuditEvent } from "../audit-events/record.js";
import type { AuditEventStore } from "../audit-events/types.js";
import { createAuthMiddleware } from "../auth/routes.js";
import { trackConnection } from "../auth/open-connections.js";
import { readSession } from "../auth/session.js";
import type { AuthUserStore } from "../auth/types.js";
import type { ProviderAccountStore } from "../providers/types.js";
import { runnerAuthHeaders, type RunnerClient } from "../runner/client.js";
import { githubAuthHeaderFor } from "../providers/github-auth-header.js";
import type { WorkspaceRecord, WorkspaceStore } from "./types.js";

type WorkspaceRouteOptions = {
  auditEventStore?: AuditEventStore;
  authSecret: string;
  sessionCookie: SessionCookieOptions;
  providerStore?: ProviderAccountStore;
  runnerClient: RunnerClient;
  runnerToken?: string;
  runnerUrl: string;
  userStore: AuthUserStore;
  workspaceStore: WorkspaceStore;
};

const currentUserId = (request: FastifyRequest, reply: FastifyReply) => {
  if (!request.currentUser) {
    reply.code(401).send({
      error: "Authentication required"
    });
    return null;
  }

  return request.currentUser.id;
};

const toWorkspaceCard = (workspace: WorkspaceRecord): WorkspaceCard => {
  return {
    id: workspace.id,
    name: workspace.name,
    repoUrl: workspace.repoUrl,
    defaultBranch: workspace.defaultBranch,
    containerId: workspace.containerId,
    volumeName: workspace.volumeName,
    status: workspace.status,
    createdAt: workspace.createdAt.toISOString(),
    updatedAt: workspace.updatedAt.toISOString()
  };
};

const reconcileWorkspaceStatus = async (
  options: WorkspaceRouteOptions,
  workspace: WorkspaceRecord
): Promise<WorkspaceRecord> => {
  if (!workspace.containerId || !options.runnerClient.inspectWorkspace) {
    return workspace;
  }

  const inspected = await options.runnerClient.inspectWorkspace({
    containerId: workspace.containerId
  });

  if ("error" in inspected) {
    if (inspected.error.code === "DOCKER_CONTAINER_NOT_FOUND") {
      return options.workspaceStore.markError(workspace.id);
    }

    return workspace;
  }

  if (inspected.status === workspace.status) {
    return workspace;
  }

  return options.workspaceStore.updateStatus(workspace.id, inspected.status);
};

const parseCreateWorkspaceBody = (
  body: unknown
): {
  ok: true;
  value: { allowedHosts: string[] | null; name: string; repoUrl: string | null };
} | {
  ok: false;
  error: string;
} => {
  if (!body || typeof body !== "object") {
    return {
      ok: false,
      error: "Workspace name is required"
    };
  }

  const input = body as { allowedHosts?: unknown; name?: unknown; repoUrl?: unknown };
  const name = typeof input.name === "string" ? input.name.trim() : "";

  if (name.length < 1) {
    return {
      ok: false,
      error: "Workspace name is required"
    };
  }

  if (name.length > 120) {
    return {
      ok: false,
      error: "Workspace name must be 120 characters or fewer"
    };
  }

  if (
    input.repoUrl !== undefined &&
    input.repoUrl !== null &&
    typeof input.repoUrl !== "string"
  ) {
    return {
      ok: false,
      error: "Repository URL must be a string"
    };
  }

  const repoUrl = typeof input.repoUrl === "string" ? input.repoUrl.trim() : "";

  if (repoUrl.length > 0) {
    const parsedRepoUrl = validateWorkspaceRepoUrl(repoUrl);

    if (!parsedRepoUrl.ok) {
      return {
        ok: false,
        error: parsedRepoUrl.error
      };
    }
  }

  const hosts =
    input.allowedHosts === undefined || input.allowedHosts === null
      ? null
      : validateAllowedHosts(input.allowedHosts);

  if (hosts && !hosts.ok) {
    return hosts;
  }

  return {
    ok: true,
    value: {
      allowedHosts: hosts?.allowedHosts ?? null,
      name,
      repoUrl: repoUrl.length > 0 ? repoUrl : null
    }
  };
};

const sendRunnerError = (
  reply: FastifyReply,
  error: { code: string; message: string }
) => {
  reply.code(502).send({
    error
  });
};

const statusForDeleteRunnerError = (code: string) => {
  if (code === "INVALID_WORKSPACE_ID") {
    return 400;
  }

  return 502;
};

const statusForExecRunnerError = (code: string) => {
  if (code === "WORKSPACE_EXEC_NOT_ALLOWED") {
    return 400;
  }

  return 502;
};

const parseExecBody = (
  body: unknown
): { ok: true; argv: string[] } | { ok: false; error: string } => {
  if (!body || typeof body !== "object") {
    return {
      ok: false,
      error: "Command is not allowed"
    };
  }

  const parsed = validateWorkspaceExecArgv((body as { argv?: unknown }).argv);

  if (!parsed.ok) {
    return parsed;
  }

  return {
    argv: parsed.argv,
    ok: true
  };
};

export const registerWorkspaceRoutes = async (
  server: FastifyInstance,
  options: WorkspaceRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);

  server.get(
    "/workspaces",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspacesResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const workspaces = await options.workspaceStore.listForUser(userId);
      const reconciledWorkspaces = await Promise.all(
        workspaces.map((workspace) => reconcileWorkspaceStatus(options, workspace))
      );

      return {
        workspaces: reconciledWorkspaces.map(toWorkspaceCard)
      };
    }
  );

  server.post(
    "/workspaces",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const parsed = parseCreateWorkspaceBody(request.body);

      if (!parsed.ok) {
        reply.code(400).send({
          error: parsed.error
        });
        return undefined;
      }

      const workspace = await options.workspaceStore.create({
        userId,
        name: parsed.value.name,
        repoUrl: parsed.value.repoUrl
      });

      if (!options.runnerClient.createWorkspace) {
        await options.workspaceStore.markError(workspace.id);
        sendRunnerError(reply, {
          code: "RUNNER_UNAVAILABLE",
          message: "Runner workspace create RPC is not configured"
        });
        return undefined;
      }

      const runnerResponse = await options.runnerClient.createWorkspace({
        allowedHosts: parsed.value.allowedHosts,
        gitAuthHeader: workspace.repoUrl?.toLowerCase().startsWith("https://github.com/")
          ? await githubAuthHeaderFor(options, userId)
          : null,
        repoUrl: workspace.repoUrl,
        userId,
        workspaceId: workspace.id
      });

      if ("error" in runnerResponse) {
        await options.workspaceStore.markError(workspace.id);
        sendRunnerError(reply, runnerResponse.error);
        return undefined;
      }

      const updated = await options.workspaceStore.updateAfterCreate(workspace.id, {
        containerId: runnerResponse.containerId,
        defaultBranch: runnerResponse.defaultBranch,
        status: runnerResponse.status,
        volumeName: runnerResponse.volumeName
      });
      await options.workspaceStore.recordSystemEvent(
        workspace.id,
        "Workspace container created"
      );

      if (workspace.repoUrl) {
        await options.workspaceStore.recordSystemEvent(
          workspace.id,
          "Repository cloned into /workspace"
        );
      }

      if (runnerResponse.defaultBranch) {
        await options.workspaceStore.recordSystemEvent(
          workspace.id,
          `Detected default branch: ${runnerResponse.defaultBranch}`
        );
      }
      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "workspace.created",
        metadata: {
          repoUrl: workspace.repoUrl
        },
        subjectId: workspace.id,
        subjectType: "workspace",
        userId,
        workspaceId: workspace.id
      });

      return reply.code(201).send({
        workspace: toWorkspaceCard(updated)
      });
    }
  );

  server.get(
    "/workspaces/:id",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const params = request.params as { id?: string };
      const workspace = await options.workspaceStore.findForUser(
        userId,
        params.id ?? ""
      );

      if (!workspace) {
        reply.code(404).send({
          error: "Workspace not found"
        });
        return undefined;
      }

      const reconciled = await reconcileWorkspaceStatus(options, workspace);

      return {
        workspace: toWorkspaceCard(reconciled)
      };
    }
  );

  server.delete<{ Params: { id: string }; Querystring: { force?: string } }>(
    "/workspaces/:id",
    {
      preHandler: authenticate
    },
    async (
      request,
      reply
    ): Promise<WorkspaceDeleteApiResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const workspace = await options.workspaceStore.findForUser(
        userId,
        request.params.id
      );

      if (!workspace) {
        reply.code(404).send({
          error: "Workspace not found"
        });
        return undefined;
      }

      if (!options.runnerClient.deleteWorkspace) {
        sendRunnerError(reply, {
          code: "RUNNER_UNAVAILABLE",
          message: "Runner workspace delete RPC is not configured"
        });
        return undefined;
      }

      const runnerResponse = await options.runnerClient.deleteWorkspace({
        removeVolume: true,
        volumeName: workspace.volumeName,
        workspaceId: workspace.id
      });

      if ("error" in runnerResponse) {
        reply.code(statusForDeleteRunnerError(runnerResponse.error.code)).send({
          error: runnerResponse.error
        });
        return undefined;
      }

      const deleted = await options.workspaceStore.delete(workspace.id);

      if (!deleted) {
        reply.code(404).send({
          error: "Workspace not found"
        });
        return undefined;
      }
      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "workspace.deleted",
        metadata: null,
        subjectId: workspace.id,
        subjectType: "workspace",
        userId,
        workspaceId: null
      });

      return {
        cleanup: runnerResponse,
        deleted: true
      };
    }
  );

  const runLifecycleAction = async (
    request: FastifyRequest,
    reply: FastifyReply,
    action: "start" | "stop"
  ): Promise<WorkspaceResponse | undefined> => {
    const userId = currentUserId(request, reply);

    if (!userId) {
      return undefined;
    }

    const params = request.params as { id?: string };
    const workspace = await options.workspaceStore.findForUser(
      userId,
      params.id ?? ""
    );

    if (!workspace) {
      reply.code(404).send({
        error: "Workspace not found"
      });
      return undefined;
    }

    if (!workspace.containerId) {
      reply.code(409).send({
        error: "Workspace container has not been created"
      });
      return undefined;
    }

    const runnerMethod =
      action === "start"
        ? options.runnerClient.startWorkspace
        : options.runnerClient.stopWorkspace;

    if (!runnerMethod) {
      sendRunnerError(reply, {
        code: "RUNNER_UNAVAILABLE",
        message: `Runner workspace ${action} RPC is not configured`
      });
      return undefined;
    }

    const runnerResponse = await runnerMethod({
      containerId: workspace.containerId
    });

    if ("error" in runnerResponse) {
      await options.workspaceStore.markError(workspace.id);
      sendRunnerError(reply, runnerResponse.error);
      return undefined;
    }

    const updated = await options.workspaceStore.updateStatus(
      workspace.id,
      runnerResponse.status
    );
    await recordAuditEvent(options.auditEventStore, request.log, {
      action: action === "start" ? "workspace.started" : "workspace.stopped",
      metadata: null,
      subjectId: workspace.id,
      subjectType: "workspace",
      userId,
      workspaceId: workspace.id
    });

    return {
      workspace: toWorkspaceCard(updated)
    };
  };

  server.post(
    "/workspaces/:id/start",
    {
      preHandler: authenticate
    },
    async (request, reply) => runLifecycleAction(request, reply, "start")
  );

  server.post(
    "/workspaces/:id/stop",
    {
      preHandler: authenticate
    },
    async (request, reply) => runLifecycleAction(request, reply, "stop")
  );

  server.post<{ Params: { id: string } }>(
    "/workspaces/:id/exec",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceExecResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const params = request.params as { id?: string };
      const workspace = await options.workspaceStore.findForUser(
        userId,
        params.id ?? ""
      );

      if (!workspace) {
        reply.code(404).send({
          error: "Workspace not found"
        });
        return undefined;
      }

      if (!workspace.containerId) {
        reply.code(409).send({
          error: "Workspace container has not been created"
        });
        return undefined;
      }

      const parsed = parseExecBody(request.body);

      if (!parsed.ok) {
        reply.code(400).send({
          error: parsed.error
        });
        return undefined;
      }

      if (!options.runnerClient.execWorkspaceCommand) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace exec RPC is not configured"
          }
        });
        return undefined;
      }

      const runnerResponse = await options.runnerClient.execWorkspaceCommand({
        argv: parsed.argv,
        containerId: workspace.containerId
      });

      if ("error" in runnerResponse) {
        reply.code(statusForExecRunnerError(runnerResponse.error.code)).send({
          error: runnerResponse.error
        });
        return undefined;
      }

      return runnerResponse;
    }
  );

  server.get<{ Params: { id: string } }>(
    "/workspaces/:id/terminal",
    {
      websocket: true
    },
    async (socket, request) => {
      const login = await readSession(request, options);

      if (!login) {
        socket.close(1008, "Authentication required");
        return;
      }

      // Its "close" event has passed, so nothing would remove it from the list.
      if (socket.readyState !== WebSocket.OPEN) {
        return;
      }

      socket.on(
        "close",
        trackConnection(login.id, () => socket.close(1008, "Signed out"))
      );

      const user = await options.userStore.findUserById(login.userId);

      if (!user) {
        socket.close(1008, "Authentication required");
        return;
      }

      const workspace = await options.workspaceStore.findForUser(
        user.id,
        request.params.id
      );

      if (!workspace) {
        socket.close(1008, "Workspace not found");
        return;
      }

      if (!workspace.containerId) {
        socket.close(1011, "Workspace container has not been created");
        return;
      }

      const runnerBaseUrl = options.runnerUrl
        .replace(/^http:/, "ws:")
        .replace(/^https:/, "wss:")
        .replace(/\/+$/, "");
      const runnerSocket = new WebSocket(
        `${runnerBaseUrl}/rpc/workspaces/terminal?containerId=${encodeURIComponent(
          workspace.containerId
        )}`,
        { headers: runnerAuthHeaders(options.runnerToken) }
      );
      let terminalStarted = false;

      const sendToClient = (message: TerminalServerMessage) => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify(message));
        }
      };

      // The workspace may be deleted while its terminal is still open.
      const recordTerminalEvent = (message: string) => {
        options.workspaceStore
          .recordSystemEvent(workspace.id, message)
          .catch((error: unknown) => {
            request.log.warn(
              { error, workspaceId: workspace.id },
              "failed to record terminal event"
            );
          });
      };

      runnerSocket.on("open", () => {
        terminalStarted = true;
        recordTerminalEvent("Terminal started");
      });

      runnerSocket.on("message", (message) => {
        if (socket.readyState === 1) {
          socket.send(message.toString());
        }
      });

      runnerSocket.on("close", () => {
        if (terminalStarted) {
          recordTerminalEvent("Terminal stopped");
        }

        if (socket.readyState === 1) {
          socket.close();
        }
      });

      runnerSocket.on("error", (error) => {
        request.log.error(
          {
            error,
            workspaceId: workspace.id
          },
          "runner terminal websocket failed"
        );
        sendToClient({
          type: "error",
          message: "Runner terminal connection failed"
        });
        socket.close(1011, "Runner terminal connection failed");
      });

      socket.on("message", (message) => {
        // After a logout, a client can go on sending until it answers the close frame.
        if (
          socket.readyState === WebSocket.OPEN &&
          runnerSocket.readyState === WebSocket.OPEN
        ) {
          runnerSocket.send(message.toString());
        }
      });

      socket.on("close", () => {
        if (
          runnerSocket.readyState === WebSocket.OPEN ||
          runnerSocket.readyState === WebSocket.CONNECTING
        ) {
          runnerSocket.close();
        }
      });
    }
  );
};
