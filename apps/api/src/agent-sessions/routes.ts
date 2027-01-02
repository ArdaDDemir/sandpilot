import type { SessionCookieOptions } from "../auth/session.js";
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import WebSocket from "ws";
import {
  agentNames,
  agentSessionNotRunningMessage,
  titleFromPrompt,
  validateAgentPrompt,
  worktreeNameOf,
  worktreeRoot,
  type AgentActivity,
  type AgentChatResponse,
  type AgentInputResponse,
  type AgentProvider,
  type AgentSessionCard,
  type AgentSessionEventsResponse,
  type AgentSessionResponse,
  type AgentSessionsResponse,
  type AgentSessionServerMessage,
  type CodexWorkspaceDiagnosticsResponse,
  type RpcResult,
  type RunnerAgentSessionStartResponse,
  type WorkspaceWorktreeAddResponse
} from "@sandpilot/shared";
import { createAuthMiddleware } from "../auth/routes.js";
import { trackConnection } from "../auth/open-connections.js";
import { readSession } from "../auth/session.js";
import type { AuthUserStore } from "../auth/types.js";
import { accountKind, agentAccessFor, type AgentAccess } from "../providers/accounts.js";
import type { ProviderAccountStore } from "../providers/types.js";
import { runnerAuthHeaders, type RunnerClient } from "../runner/client.js";
import { sendRunnerError, sendRunnerNotConfigured } from "../runner/runner-errors.js";
import type { WorkspaceRecord, WorkspaceStore } from "../workspaces/types.js";
import { parseAgentAnswer, parseSessionResume, parseSessionStart } from "./requests.js";
import type { AgentSessionRecord, AgentSessionStore } from "./types.js";

type WorkspaceRequest = FastifyRequest<{ Params: { id: string } }>;
type SessionRequest = FastifyRequest<{ Params: { id: string; sessionId: string } }>;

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
  session: AgentSessionRecord,
  activity: AgentActivity | null = null
): AgentSessionCard => ({
  id: session.id,
  activity,
  title: session.title,
  issueNumber: session.issueNumber,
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

const newProviderSessionId = (provider: AgentProvider) => {
  switch (provider) {
    case "CLAUDE":
      return randomUUID();
    case "OPENCODE":
      return `ses_${randomUUID().replaceAll("-", "")}`;
    case "CODEX":
      // Codex chooses its own id. The runner finds the conversation in the folder of the session.
      return null;
  }
};

const startOnRunner = async (
  { runnerClient }: AgentSessionRouteOptions,
  input: {
    access: Extract<AgentAccess, { ok: true }>;
    agentSessionId: string;
    containerId: string;
    prompt: string | null;
    provider: AgentProvider;
    providerSessionId: string | null;
    resume: boolean;
    userId: string;
    workspaceId: string;
    worktree: string | null;
  }
): Promise<RpcResult<RunnerAgentSessionStartResponse>> => {
  const { agentSessionId, containerId, prompt, provider, providerSessionId, workspaceId, worktree } =
    input;
  const { account, credential } = input.access;

  if (provider === "CODEX" && runnerClient.startCodexSession) {
    return runnerClient.startCodexSession({
      accountId: account?.loginId ?? null,
      agentSessionId,
      containerId,
      credential,
      prompt,
      resume: input.resume,
      userId: input.userId,
      workspaceId,
      worktree
    });
  }

  if (provider !== "CODEX" && providerSessionId && runnerClient.startAgentSession) {
    return runnerClient.startAgentSession({
      agentSessionId,
      containerId,
      credential,
      loginProfile: account && accountKind(account) === "LOGIN" ? account.id : null,
      prompt,
      provider,
      providerSessionId,
      workspaceId,
      worktree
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

const isActive = ({ status }: AgentSessionRecord) =>
  status === "RUNNING" || status === "STARTING";

const alreadyRunningMessage = ({ branchName, provider }: AgentSessionRecord) =>
  `${provider === "OPENCODE" ? "An" : "A"} ${agentNames[provider]} session already runs ${
    branchName ? `on ${branchName}` : "in the project folder"
  }. Stop it first, or start this one on another branch.`;

/** Corrects a session that ended while nobody listened, such as when the runner restarted. */
const refreshSession = async (
  options: AgentSessionRouteOptions,
  session: AgentSessionRecord
): Promise<AgentSessionRecord> => {
  if (!isActive(session) || !options.runnerClient.getAgentSessionStatus) {
    return session;
  }

  const runnerStatus = await options.runnerClient.getAgentSessionStatus({
    agentSessionId: session.id
  });

  return "error" in runnerStatus || runnerStatus.status === "RUNNING"
    ? session
    : options.agentSessionStore.updateStatus(session.id, "STOPPED", {
        endedAt: new Date()
      });
};

/** Asks the runner once what all agents of the workspace do. */
const cardsWithActivity = async (
  options: AgentSessionRouteOptions,
  workspaceId: string,
  sessions: AgentSessionRecord[]
): Promise<AgentSessionCard[]> => {
  const result = sessions.some(({ status }) => status === "RUNNING")
    ? await options.runnerClient.getAgentActivities?.({ workspaceId })
    : undefined;

  if (!result || "error" in result) {
    return sessions.map((session) => toAgentSessionCard(session));
  }

  return Promise.all(
    sessions.map(async (session) => {
      const activity = result.activities[session.id];

      return session.status === "RUNNING" && !activity
        ? toAgentSessionCard(await refreshSession(options, session))
        : toAgentSessionCard(session, activity);
    })
  );
};

export const registerAgentSessionRoutes = async (
  server: FastifyInstance,
  options: AgentSessionRouteOptions
) => {
  const { agentSessionStore, runnerClient, workspaceStore } = options;
  // Shared by every browser that watches a session, so output is stored once, in order.
  const transcripts = new Map<string, { seq: number; writes: Promise<void> }>();
  const authenticate = createAuthMiddleware(options);

  const refuse = (reply: FastifyReply, status: number, error: string) => {
    reply.code(status).send({ error });

    return null;
  };

  // These answer the request themselves when they return null.
  const findWorkspace = async (request: WorkspaceRequest, reply: FastifyReply) => {
    const userId = currentUserId(request, reply);

    if (!userId) {
      return null;
    }

    const workspace = await workspaceStore.findForUser(userId, request.params.id);

    return workspace ? { userId, workspace } : refuse(reply, 404, "Workspace not found");
  };

  const findSession = async (request: SessionRequest, reply: FastifyReply) => {
    const owned = await findWorkspace(request, reply);

    if (!owned) {
      return null;
    }

    const session = await agentSessionStore.findForWorkspace(
      owned.workspace.id,
      request.params.sessionId
    );

    return session ? { ...owned, session } : refuse(reply, 404, "Agent session not found");
  };

  const containerOf = (reply: FastifyReply, { containerId }: WorkspaceRecord) =>
    containerId ?? refuse(reply, 409, "Workspace container has not been created");

  /** The container of a workspace in which this agent can start, and the account for it. */
  const prepareStart = async (
    reply: FastifyReply,
    { userId, workspace }: { userId: string; workspace: WorkspaceRecord },
    provider: AgentProvider,
    accountId: string | null | undefined
  ) => {
    const containerId = containerOf(reply, workspace);

    if (!containerId) {
      return null;
    }

    if ((await reconcileWorkspaceStatus(options, workspace)).status !== "RUNNING") {
      return refuse(
        reply,
        409,
        `Workspace must be running before starting ${agentNames[provider]}`
      );
    }

    const access = await agentAccessFor(options, userId, provider, accountId);

    return access.ok ? { access, containerId } : refuse(reply, 409, access.error);
  };

  /** Two agents in one folder would mix their changes. */
  const isFolderFree = async (
    reply: FastifyReply,
    workspaceId: string,
    worktreePath: string | null
  ) => {
    const found = await agentSessionStore.findActiveInFolder(workspaceId, worktreePath);
    const session = found && (await refreshSession(options, found));

    return session && isActive(session)
      ? refuse(reply, 409, alreadyRunningMessage(session))
      : true;
  };

  const addFolder = async (
    reply: FastifyReply,
    input: { branch: string; containerId: string; name?: string }
  ): Promise<WorkspaceWorktreeAddResponse | null> => {
    if (!runnerClient.addWorkspaceWorktree) {
      sendRunnerNotConfigured(reply, "workspace git worktree");
      return null;
    }

    const added = await runnerClient.addWorkspaceWorktree(input);

    if ("error" in added) {
      sendRunnerError(reply, added.error);
      return null;
    }

    return added;
  };

  /** Puts the folder of an earlier session back, if it was removed in the meantime. */
  const restoreFolder = async (
    reply: FastifyReply,
    containerId: string,
    { branchName, workspaceId, worktreePath }: AgentSessionRecord
  ) => {
    const name = worktreeNameOf(worktreePath);

    if (!name || !branchName) {
      return true;
    }

    const existing = await runnerClient.listWorkspaceWorktrees?.({ containerId });

    if (existing && "error" in existing) {
      sendRunnerError(reply, existing.error);
      return null;
    }

    const folder = existing?.worktrees.find((item) => item.name === name);

    if (!folder) {
      return addFolder(reply, { branch: branchName, containerId, name });
    }

    // Two branches can lead to the same name, such as "fix/a" and "fix-a".
    const isOfAnother =
      folder.branch !== branchName &&
      (await agentSessionStore.listForWorkspace(workspaceId)).some(
        (other) => other.worktreePath === worktreePath && other.branchName === folder.branch
      );

    return isOfAnother
      ? refuse(
          reply,
          409,
          `The folder of this session is on ${folder.branch} now, which another session uses. Switch it to ${branchName} in the Git tab, or start a new session on ${branchName}.`
        )
      : true;
  };

  /** A session that started without a task gets the name of its first one. */
  const nameAfter = async (session: AgentSessionRecord, prompt: string | null) => {
    const title = session.title || !prompt ? null : titleFromPrompt(prompt);

    if (title) {
      await agentSessionStore.updateTitle(session.id, title);
    }
  };

  server.get<{ Params: { id: string } }>(
    "/workspaces/:id/agent-sessions",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<AgentSessionsResponse | undefined> => {
      const owned = await findWorkspace(request, reply);

      if (!owned) {
        return undefined;
      }

      const { id } = owned.workspace;

      return {
        agentSessions: await cardsWithActivity(
          options,
          id,
          await agentSessionStore.listForWorkspace(id)
        )
      };
    }
  );

  server.get<{ Params: { id: string; sessionId: string } }>(
    "/workspaces/:id/agent-sessions/:sessionId/events",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<AgentSessionEventsResponse | undefined> => {
      const owned = await findSession(request, reply);

      if (!owned) {
        return undefined;
      }

      const events =
        (await agentSessionStore.listEventsForSession?.(
          owned.workspace.id,
          owned.session.id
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
      const parsed = parseSessionStart(request.body);

      if (!parsed.ok) {
        refuse(reply, 400, parsed.error);
        return undefined;
      }

      const { accountId, branch, issueNumber, prompt, provider, title } = parsed.value;
      const owned = await findWorkspace(request, reply);
      const ready = owned && (await prepareStart(reply, owned, provider, accountId));

      if (!ready) {
        return undefined;
      }

      const { access, containerId } = ready;
      const workspaceId = owned.workspace.id;
      const folder = branch ? await addFolder(reply, { branch, containerId }) : null;

      if (branch && !folder) {
        return undefined;
      }

      const worktreePath = folder ? `${worktreeRoot}/${folder.name}` : null;

      if (!(await isFolderFree(reply, workspaceId, worktreePath))) {
        return undefined;
      }

      const session = await agentSessionStore.create({
        accountId: access.account?.id ?? null,
        branchName: branch,
        issueNumber,
        provider,
        title,
        workspaceId,
        worktreePath
      });
      const providerSessionId = newProviderSessionId(provider);
      const started = await startOnRunner(options, {
        access,
        agentSessionId: session.id,
        containerId,
        prompt,
        provider,
        providerSessionId,
        resume: false,
        userId: owned.userId,
        workspaceId,
        worktree: folder?.name ?? null
      });

      if ("error" in started) {
        await agentSessionStore.updateStatus(session.id, "ERROR", {
          endedAt: new Date()
        });

        if (folder?.created) {
          // Nothing has worked there. The branch stays, and so does the folder if this fails.
          await runnerClient.removeWorkspaceWorktree?.({
            containerId,
            force: true,
            worktree: folder.name
          });
        }

        sendRunnerError(reply, started.error);
        return undefined;
      }

      const updatedSession = await agentSessionStore.updateStatus(session.id, "RUNNING", {
        processId: started.processId,
        ...(providerSessionId ? { providerSessionId } : {}),
        startedAt: new Date()
      });

      await workspaceStore.recordSystemEvent(
        workspaceId,
        `${agentNames[provider]} session started`
      );

      return reply.code(201).send({
        agentSession: toAgentSessionCard(updatedSession, "WORKING")
      });
    }
  );

  server.post<{ Params: { id: string; sessionId: string } }>(
    "/workspaces/:id/agent-sessions/:sessionId/resume",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<AgentSessionResponse | undefined> => {
      const parsed = parseSessionResume(request.body);

      if (!parsed.ok) {
        refuse(reply, 400, parsed.error);
        return undefined;
      }

      const { accountId, prompt } = parsed.value;
      const owned = await findSession(request, reply);

      if (!owned) {
        return undefined;
      }

      const { session, userId, workspace } = owned;
      const agentName = agentNames[session.provider];

      if (isActive(await refreshSession(options, session))) {
        refuse(reply, 409, `${agentName} session is already running`);
        return undefined;
      }

      if (session.provider !== "CODEX" && !session.providerSessionId) {
        refuse(reply, 409, `${agentName} resume id is not available for this session`);
        return undefined;
      }

      const ready = await prepareStart(
        reply,
        owned,
        session.provider,
        // Claude Code may have signed in by itself, and then does so again.
        accountId !== undefined
          ? accountId
          : (session.accountId ?? (session.provider === "CLAUDE" ? null : undefined))
      );

      if (
        !ready ||
        !(await isFolderFree(reply, workspace.id, session.worktreePath)) ||
        !(await restoreFolder(reply, ready.containerId, session))
      ) {
        return undefined;
      }

      const started = await startOnRunner(options, {
        access: ready.access,
        agentSessionId: session.id,
        containerId: ready.containerId,
        prompt,
        provider: session.provider,
        providerSessionId: session.providerSessionId ?? null,
        resume: true,
        userId,
        workspaceId: workspace.id,
        worktree: worktreeNameOf(session.worktreePath)
      });

      if ("error" in started) {
        await agentSessionStore.updateStatus(session.id, "ERROR", {
          endedAt: new Date()
        });
        sendRunnerError(reply, started.error);
        return undefined;
      }

      await nameAfter(session, prompt);

      const updatedSession = await agentSessionStore.updateStatus(session.id, "RUNNING", {
        accountId: ready.access.account?.id ?? null,
        endedAt: null,
        processId: started.processId,
        startedAt: new Date()
      });

      await workspaceStore.recordSystemEvent(workspace.id, `${agentName} session resumed`);

      return {
        agentSession: toAgentSessionCard(updatedSession, "WORKING")
      };
    }
  );

  // A browser asks for this again and again, so successful requests are not logged.
  server.get<{
    Params: { id: string; sessionId: string };
    Querystring: { cursor?: string };
  }>(
    "/workspaces/:id/agent-sessions/:sessionId/messages",
    {
      logLevel: "warn",
      preHandler: authenticate
    },
    async (request, reply): Promise<AgentChatResponse | undefined> => {
      const owned = await findSession(request, reply);
      const containerId = owned && containerOf(reply, owned.workspace);

      if (!containerId) {
        return undefined;
      }

      if (!runnerClient.readAgentChat) {
        sendRunnerNotConfigured(reply, "agent chat");
        return undefined;
      }

      const { cursor } = request.query;
      const result = await runnerClient.readAgentChat({
        agentSessionId: owned.session.id,
        containerId,
        cursor: typeof cursor === "string" && cursor.length <= 500 ? cursor : null,
        provider: owned.session.provider,
        providerSessionId: owned.session.providerSessionId ?? null
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );

  server.post<{ Body: { prompt?: unknown } | null; Params: { id: string; sessionId: string } }>(
    "/workspaces/:id/agent-sessions/:sessionId/prompt",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<AgentInputResponse | undefined> => {
      const input = validateAgentPrompt(request.body?.prompt);

      if (!input.ok) {
        refuse(reply, 400, input.error);
        return undefined;
      }

      const owned = await findSession(request, reply);

      if (!owned) {
        return undefined;
      }

      if (!runnerClient.sendAgentPrompt) {
        sendRunnerNotConfigured(reply, "agent prompt");
        return undefined;
      }

      const result = await runnerClient.sendAgentPrompt({
        agentSessionId: owned.session.id,
        prompt: input.prompt
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      await nameAfter(owned.session, input.prompt);

      return result;
    }
  );

  server.post<{ Params: { id: string; sessionId: string } }>(
    "/workspaces/:id/agent-sessions/:sessionId/answer",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<AgentInputResponse | undefined> => {
      const answer = parseAgentAnswer(request.body);

      if (!answer.ok) {
        refuse(reply, 400, answer.error);
        return undefined;
      }

      const owned = await findSession(request, reply);

      if (!owned) {
        return undefined;
      }

      if (!runnerClient.answerAgent) {
        sendRunnerNotConfigured(reply, "agent answer");
        return undefined;
      }

      const result = await runnerClient.answerAgent({
        ...answer.value,
        agentSessionId: owned.session.id
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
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
      const owned = await findWorkspace(request, reply);
      const containerId = owned && containerOf(reply, owned.workspace);

      if (!containerId) {
        return undefined;
      }

      if (!runnerClient.getCodexWorkspaceDiagnostics) {
        sendRunnerNotConfigured(reply, "Codex diagnostics");
        return undefined;
      }

      const diagnostics = await runnerClient.getCodexWorkspaceDiagnostics({
        containerId
      });

      if ("error" in diagnostics) {
        sendRunnerError(reply, diagnostics.error);
        return undefined;
      }

      const access = await agentAccessFor(options, owned.userId, "CODEX", undefined);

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
      const owned = await findSession(request, reply);

      if (!owned) {
        return undefined;
      }

      const { session, workspace } = owned;
      const stopped = await runnerClient.stopAgentSession?.({
        agentSessionId: session.id
      });

      if (stopped && "error" in stopped) {
        sendRunnerError(reply, stopped.error);
        return undefined;
      }

      const updatedSession = await agentSessionStore.updateStatus(session.id, "STOPPED", {
        endedAt: new Date()
      });

      await workspaceStore.recordSystemEvent(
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

      const storeOutput = async (data: string) =>
        options.agentSessionStore.recordEventForSession?.({
          agentSessionId: session.id,
          data,
          stream: "STDOUT",
          workspaceId: workspace.id
        });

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
