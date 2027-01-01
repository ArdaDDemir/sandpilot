import type { SessionCookieOptions } from "../auth/session.js";
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import WebSocket from "ws";
import {
  agentNames,
  agentSessionNotRunningMessage,
  type AgentProvider,
  type AgentSessionCard,
  type AgentSessionCreateRequest,
  type AgentSessionEventsResponse,
  type AgentSessionResponse,
  type AgentSessionResumeRequest,
  type AgentSessionsResponse,
  type AgentSessionServerMessage,
  type CodexWorkspaceDiagnosticsResponse,
  type RpcResult,
  type RunnerAgentSessionStartResponse
} from "@sandpilot/shared";
import { createAuthMiddleware } from "../auth/routes.js";
import { getSessionCookie, verifySessionToken } from "../auth/session.js";
import type { AuthUserStore } from "../auth/types.js";
import { accountKind, agentAccessFor, type AgentAccess } from "../providers/accounts.js";
import type { ProviderAccountStore } from "../providers/types.js";
import { runnerAuthHeaders, type RunnerClient } from "../runner/client.js";
import type { WorkspaceRecord, WorkspaceStore } from "../workspaces/types.js";
import type { AgentSessionRecord, AgentSessionStore } from "./types.js";

type AgentSessionRouteOptions = {
  authSecret: string;
  sessionCookie: SessionCookieOptions;
  providerStore: ProviderAccountStore;
  runnerClient: RunnerClient;
  runnerToken?: string;
  runnerUrl: string;
  userStore: AuthUserStore;
  workspaceStore: WorkspaceStore;
  agentSessionStore: AgentSessionStore;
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

const toAgentSessionCard = (
  session: AgentSessionRecord
): AgentSessionCard => ({
  id: session.id,
  accountId: session.accountId,
  workspaceId: session.workspaceId,
  provider: session.provider,
  status: session.status,
  branchName: session.branchName,
  worktreePath: session.worktreePath,
  processId: session.processId,
  providerSessionId: session.providerSessionId ?? null,
  startedAt: session.startedAt?.toISOString() ?? null,
  endedAt: session.endedAt?.toISOString() ?? null,
  createdAt: session.createdAt.toISOString(),
  updatedAt: session.updatedAt.toISOString()
});

const toAgentSessionEvent = (
  event: Awaited<ReturnType<NonNullable<AgentSessionStore["listEventsForSession"]>>>[number]
) => ({
  createdAt: event.createdAt.toISOString(),
  data: event.data,
  stream: event.stream
});

const codexResumePattern =
  /\bcodex\s+resume\s+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;

export const extractCodexProviderSessionId = (data: string) =>
  codexResumePattern.exec(data)?.[1] ?? null;

const isAccountChoice = (value: unknown): value is string | null | undefined =>
  value === undefined || value === null || typeof value === "string";

const parseCreateBody = (
  body: unknown
): { ok: true; value: AgentSessionCreateRequest } | { ok: false; error: string } => {
  if (!body || typeof body !== "object") {
    return {
      ok: false,
      error: "Provider is required"
    };
  }

  const provider = (body as { provider?: unknown }).provider;

  if (provider !== "CODEX" && provider !== "CLAUDE" && provider !== "OPENCODE") {
    return {
      ok: false,
      error: "Provider must be CODEX, CLAUDE, or OPENCODE"
    };
  }

  const accountId = (body as { accountId?: unknown }).accountId;

  if (!isAccountChoice(accountId)) {
    return {
      ok: false,
      error: "accountId must be a string or null"
    };
  }

  return {
    ok: true,
    value: {
      accountId,
      provider
    }
  };
};

const newProviderSessionId = (provider: AgentProvider) => {
  switch (provider) {
    case "CLAUDE":
      return randomUUID();
    case "OPENCODE":
      return `ses_${randomUUID().replaceAll("-", "")}`;
    case "CODEX":
      // Codex chooses its own id and prints it when a session ends.
      return null;
  }
};

const startOnRunner = async (
  { runnerClient }: AgentSessionRouteOptions,
  input: {
    access: Extract<AgentAccess, { ok: true }>;
    agentSessionId: string;
    containerId: string;
    provider: AgentProvider;
    providerSessionId: string | null;
    userId: string;
    workspaceId: string;
  }
): Promise<RpcResult<RunnerAgentSessionStartResponse>> => {
  const { agentSessionId, containerId, provider, providerSessionId, workspaceId } = input;
  const { account, credential } = input.access;

  if (provider === "CODEX" && runnerClient.startCodexSession) {
    return runnerClient.startCodexSession({
      accountId: account?.loginId ?? null,
      agentSessionId,
      containerId,
      credential,
      ...(providerSessionId ? { resumeProviderSessionId: providerSessionId } : {}),
      userId: input.userId,
      workspaceId
    });
  }

  if (provider !== "CODEX" && providerSessionId && runnerClient.startAgentSession) {
    return runnerClient.startAgentSession({
      agentSessionId,
      containerId,
      credential,
      loginProfile: account && accountKind(account) === "LOGIN" ? account.id : null,
      provider,
      providerSessionId,
      workspaceId
    });
  }

  return {
    error: {
      code: "RUNNER_UNAVAILABLE",
      message: `Runner ${agentNames[provider]} session RPC is not configured`
    }
  };
};

const reconcileWorkspaceStatus = async (
  options: AgentSessionRouteOptions,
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

const alreadyRunningMessage = (session: AgentSessionRecord) =>
  `${session.provider === "OPENCODE" ? "An" : "A"} ${agentNames[session.provider]} session is already running`;

const reconcileActiveSession = async (
  options: AgentSessionRouteOptions,
  session: AgentSessionRecord | null
) => {
  if (!session || !options.runnerClient.getAgentSessionStatus) {
    return session;
  }

  const runnerStatus = await options.runnerClient.getAgentSessionStatus({
    agentSessionId: session.id
  });

  if ("error" in runnerStatus || runnerStatus.status === "RUNNING") {
    return session;
  }

  await options.agentSessionStore.updateStatus(session.id, "STOPPED", {
    endedAt: new Date()
  });

  return null;
};

export const registerAgentSessionRoutes = async (
  server: FastifyInstance,
  options: AgentSessionRouteOptions
) => {
  // Shared by every browser that watches a session, so output is stored once, in order.
  const transcripts = new Map<string, { seq: number; writes: Promise<void> }>();
  const authenticate = createAuthMiddleware(options);

  server.get<{ Params: { id: string } }>(
    "/workspaces/:id/agent-sessions",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<AgentSessionsResponse | undefined> => {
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

      const sessions = await options.agentSessionStore.listForWorkspace(workspace.id);

      return {
        agentSessions: sessions.map(toAgentSessionCard)
      };
    }
  );

  server.get<{ Params: { id: string; sessionId: string } }>(
    "/workspaces/:id/agent-sessions/:sessionId/events",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<AgentSessionEventsResponse | undefined> => {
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

      const session = await options.agentSessionStore.findForWorkspace(
        workspace.id,
        request.params.sessionId
      );

      if (!session) {
        reply.code(404).send({
          error: "Agent session not found"
        });
        return undefined;
      }

      const events =
        (await options.agentSessionStore.listEventsForSession?.(
          workspace.id,
          session.id
        )) ?? [];

      return {
        events: events.map(toAgentSessionEvent)
      };
    }
  );

  server.post<{ Params: { id: string } }>(
    "/workspaces/:id/agent-sessions",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<AgentSessionResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const parsed = parseCreateBody(request.body);

      if (!parsed.ok) {
        reply.code(400).send({
          error: parsed.error
        });
        return undefined;
      }

      const { accountId, provider } = parsed.value;
      const agentName = agentNames[provider];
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

      if (!workspace.containerId) {
        reply.code(409).send({
          error: "Workspace container has not been created"
        });
        return undefined;
      }

      const reconciledWorkspace = await reconcileWorkspaceStatus(options, workspace);

      if (reconciledWorkspace.status !== "RUNNING") {
        reply.code(409).send({
          error: `Workspace must be running before starting ${agentName}`
        });
        return undefined;
      }

      const access = await agentAccessFor(options, userId, provider, accountId);

      if (!access.ok) {
        reply.code(409).send({
          error: access.error
        });
        return undefined;
      }

      const activeSession = await reconcileActiveSession(
        options,
        await options.agentSessionStore.findActiveForWorkspace(workspace.id)
      );

      if (activeSession) {
        reply.code(409).send({
          error: alreadyRunningMessage(activeSession)
        });
        return undefined;
      }

      const session = await options.agentSessionStore.create({
        accountId: access.account?.id ?? null,
        provider,
        workspaceId: reconciledWorkspace.id
      });

      const providerSessionId = newProviderSessionId(provider);
      const runnerResponse = await startOnRunner(options, {
        access,
        agentSessionId: session.id,
        containerId: workspace.containerId,
        provider,
        providerSessionId,
        userId,
        workspaceId: reconciledWorkspace.id
      });

      if ("error" in runnerResponse) {
        await options.agentSessionStore.updateStatus(session.id, "ERROR", {
          endedAt: new Date()
        });
        reply.code(502).send({
          error: runnerResponse.error
        });
        return undefined;
      }

      const updatedSession = await options.agentSessionStore.updateStatus(
        session.id,
        "RUNNING",
        {
          processId: runnerResponse.processId,
          ...(providerSessionId ? { providerSessionId } : {}),
          startedAt: new Date()
        }
      );

      await options.workspaceStore.recordSystemEvent(
        reconciledWorkspace.id,
        `${agentName} session started`
      );

      return reply.code(201).send({
        agentSession: toAgentSessionCard(updatedSession)
      });
    }
  );

  server.post<{ Params: { id: string; sessionId: string } }>(
    "/workspaces/:id/agent-sessions/:sessionId/resume",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<AgentSessionResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const accountId = (request.body as AgentSessionResumeRequest | null | undefined)
        ?.accountId;

      if (!isAccountChoice(accountId)) {
        reply.code(400).send({
          error: "accountId must be a string or null"
        });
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

      if (!workspace.containerId) {
        reply.code(409).send({
          error: "Workspace container has not been created"
        });
        return undefined;
      }

      const session = await options.agentSessionStore.findForWorkspace(
        workspace.id,
        request.params.sessionId
      );

      if (!session) {
        reply.code(404).send({
          error: "Agent session not found"
        });
        return undefined;
      }

      const agentName = agentNames[session.provider];

      if (session.status === "RUNNING" || session.status === "STARTING") {
        reply.code(409).send({
          error: `${agentName} session is already running`
        });
        return undefined;
      }

      if (!session.providerSessionId) {
        reply.code(409).send({
          error: `${agentName} resume id is not available for this session`
        });
        return undefined;
      }

      const reconciledWorkspace = await reconcileWorkspaceStatus(options, workspace);

      if (reconciledWorkspace.status !== "RUNNING") {
        reply.code(409).send({
          error: `Workspace must be running before starting ${agentName}`
        });
        return undefined;
      }

      const access = await agentAccessFor(
        options,
        userId,
        session.provider,
        // Claude Code may have signed in by itself, and then does so again.
        accountId !== undefined
          ? accountId
          : (session.accountId ?? (session.provider === "CLAUDE" ? null : undefined))
      );

      if (!access.ok) {
        reply.code(409).send({
          error: access.error
        });
        return undefined;
      }

      const activeSession = await reconcileActiveSession(
        options,
        await options.agentSessionStore.findActiveForWorkspace(workspace.id)
      );

      if (activeSession) {
        reply.code(409).send({
          error: alreadyRunningMessage(activeSession)
        });
        return undefined;
      }

      const runnerResponse = await startOnRunner(options, {
        access,
        agentSessionId: session.id,
        containerId: workspace.containerId,
        provider: session.provider,
        providerSessionId: session.providerSessionId,
        userId,
        workspaceId: reconciledWorkspace.id
      });

      if ("error" in runnerResponse) {
        await options.agentSessionStore.updateStatus(session.id, "ERROR", {
          endedAt: new Date()
        });
        reply.code(502).send({
          error: runnerResponse.error
        });
        return undefined;
      }

      const updatedSession = await options.agentSessionStore.updateStatus(
        session.id,
        "RUNNING",
        {
          accountId: access.account?.id ?? null,
          endedAt: null,
          processId: runnerResponse.processId,
          startedAt: new Date()
        }
      );

      await options.workspaceStore.recordSystemEvent(
        reconciledWorkspace.id,
        `${agentName} session resumed`
      );

      return {
        agentSession: toAgentSessionCard(updatedSession)
      };
    }
  );

  server.get<{ Params: { id: string } }>(
    "/workspaces/:id/agent-sessions/codex/diagnostics",
    {
      preHandler: authenticate
    },
    async (
      request,
      reply
    ): Promise<CodexWorkspaceDiagnosticsResponse | undefined> => {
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

      if (!workspace.containerId) {
        reply.code(409).send({
          error: "Workspace container has not been created"
        });
        return undefined;
      }

      if (!options.runnerClient.getCodexWorkspaceDiagnostics) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner Codex diagnostics RPC is not configured"
          }
        });
        return undefined;
      }

      const diagnostics = await options.runnerClient.getCodexWorkspaceDiagnostics({
        containerId: workspace.containerId
      });

      if ("error" in diagnostics) {
        reply.code(502).send({
          error: diagnostics.error
        });
        return undefined;
      }

      const access = await agentAccessFor(options, userId, "CODEX", undefined);

      return {
        checks: [
          ...diagnostics.checks,
          {
            id: "codex-account",
            label: "Codex account",
            message: access.ok ? "An account is connected." : access.error,
            status: access.ok ? "OK" : "ERROR"
          }
        ]
      };
    }
  );

  server.post<{ Params: { id: string; sessionId: string } }>(
    "/workspaces/:id/agent-sessions/:sessionId/stop",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<AgentSessionResponse | undefined> => {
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

      const session = await options.agentSessionStore.findForWorkspace(
        workspace.id,
        request.params.sessionId
      );

      if (!session) {
        reply.code(404).send({
          error: "Agent session not found"
        });
        return undefined;
      }

      if (options.runnerClient.stopAgentSession) {
        const runnerResponse = await options.runnerClient.stopAgentSession({
          agentSessionId: session.id
        });

        if ("error" in runnerResponse) {
          reply.code(502).send({
            error: runnerResponse.error
          });
          return undefined;
        }
      }

      const updatedSession = await options.agentSessionStore.updateStatus(
        session.id,
        "STOPPED",
        {
          endedAt: new Date()
        }
      );

      await options.workspaceStore.recordSystemEvent(
        workspace.id,
        `${agentNames[session.provider]} session stopped`
      );

      return {
        agentSession: toAgentSessionCard(updatedSession)
      };
    }
  );

  server.get<{ Params: { id: string; sessionId: string } }>(
    "/workspaces/:id/agent-sessions/:sessionId/stream",
    {
      websocket: true
    },
    async (socket, request) => {
      const userId = await verifySessionToken(
        getSessionCookie(request),
        options.authSecret
      );

      if (!userId) {
        socket.close(1008, "Authentication required");
        return;
      }

      const user = await options.userStore.findUserById(userId);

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

      const session = await options.agentSessionStore.findForWorkspace(
        workspace.id,
        request.params.sessionId
      );

      if (!session) {
        socket.close(1008, "Agent session not found");
        return;
      }

      const runnerBaseUrl = options.runnerUrl
        .replace(/^http:/, "ws:")
        .replace(/^https:/, "wss:")
        .replace(/\/+$/, "");
      const runnerSocket = new WebSocket(
        `${runnerBaseUrl}/rpc/agent-sessions/stream?agentSessionId=${encodeURIComponent(
          session.id
        )}`,
        { headers: runnerAuthHeaders(options.runnerToken) }
      );
      let sessionStopped = false;

      const markSessionStopped = () => {
        if (sessionStopped) {
          return;
        }

        sessionStopped = true;
        // The workspace, and its sessions, may be deleted while the stream is open.
        options.agentSessionStore
          .updateStatus(session.id, "STOPPED", { endedAt: new Date() })
          .catch((error: unknown) => {
            request.log.warn(
              { error, sessionId: session.id },
              "failed to record session end"
            );
          });
      };

      const sendToClient = (message: AgentSessionServerMessage) => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify(message));
        }
      };

      const transcript = transcripts.get(session.id) ?? {
        seq: 0,
        writes: Promise.resolve()
      };
      transcripts.set(session.id, transcript);

      const storeOutput = async (data: string) => {
        await options.agentSessionStore.recordEventForSession?.({
          agentSessionId: session.id,
          data,
          stream: "STDOUT",
          workspaceId: workspace.id
        });

        // Other agents run with an id that Sandpilot chose, whatever their output says.
        const providerSessionId =
          session.provider === "CODEX" ? extractCodexProviderSessionId(data) : null;

        if (
          providerSessionId &&
          providerSessionId !== (session.providerSessionId ?? null)
        ) {
          await options.agentSessionStore.updateProviderSessionId?.(
            session.id,
            providerSessionId
          );
          session.providerSessionId = providerSessionId;
        }
      };

      const handleRunnerMessage = (message: AgentSessionServerMessage) => {
        if (
          message.type === "disconnected" ||
          (message.type === "error" &&
            message.message === agentSessionNotRunningMessage)
        ) {
          markSessionStopped();
          return;
        }

        if (message.type !== "output") {
          return;
        }

        if (message.seq !== undefined) {
          if (message.seq <= transcript.seq) {
            return;
          }

          transcript.seq = message.seq;
        }

        transcript.writes = transcript.writes
          .then(() => storeOutput(message.data))
          .catch((error: unknown) => {
            request.log.warn(
              { error, sessionId: session.id },
              "failed to store agent output"
            );
          });
      };

      runnerSocket.on("message", (rawMessage) => {
        const payload = rawMessage.toString();

        if (socket.readyState === WebSocket.OPEN) {
          socket.send(payload);
        }

        try {
          handleRunnerMessage(JSON.parse(payload) as AgentSessionServerMessage);
        } catch {
          // The dashboard already received the original payload.
        }
      });

      runnerSocket.on("close", () => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.close();
        }
      });

      runnerSocket.on("error", (error) => {
        request.log.error(
          {
            error,
            sessionId: session.id,
            workspaceId: workspace.id
          },
          "runner agent session websocket failed"
        );
        sendToClient({
          type: "error",
          message: "Runner agent session connection failed"
        });
        socket.close(1011, "Runner agent session connection failed");
      });

      socket.on("message", (message) => {
        if (runnerSocket.readyState === WebSocket.OPEN) {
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
