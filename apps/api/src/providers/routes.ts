import type { SessionCookieOptions } from "../auth/session.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  maxAccountLabelLength,
  providerCatalog,
  type AiProvider,
  type CodexAuthEvent,
  type ProviderAccountRequest,
  type ProviderAccountResponse,
  type ProviderStatus,
  type ProvidersResponse,
  type RpcError
} from "@sandpilot/shared";
import { recordAuditEvent } from "../audit-events/record.js";
import type { AuditEventStore } from "../audit-events/types.js";
import { createAuthMiddleware } from "../auth/routes.js";
import type { AuthUserStore } from "../auth/types.js";
import {
  accountKind,
  freeLabel,
  isLabelTaken,
  parseLabel,
  toProviderAccount
} from "./accounts.js";
import {
  encryptAgentCredential,
  modelProviderName,
  parseModelProvider,
  verifyAgentKey
} from "./agent-keys.js";
import { encryptProviderCredential } from "./credentials.js";
import { verifyGitHubToken } from "./github.js";
import type {
  ProviderAccountChanges,
  ProviderAccountRecord,
  ProviderAccountStore
} from "./types.js";
import type { RunnerClient } from "../runner/client.js";

type ProviderRouteOptions = {
  auditEventStore?: AuditEventStore;
  authSecret: string;
  sessionCookie: SessionCookieOptions;
  providerStore: ProviderAccountStore;
  runnerClient: RunnerClient;
  userStore: AuthUserStore;
};

const providers = providerCatalog.map((provider) => provider.provider);
const providerSet = new Set<string>(providers);

const parseProvider = (value: string): AiProvider | null => {
  const normalized = value.toUpperCase();

  if (!providerSet.has(normalized)) {
    return null;
  }

  return normalized as AiProvider;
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

const runnerUnreachableError = {
  code: "RUNNER_UNREACHABLE" as const,
  message:
    "Sandpilot runner is not reachable. Make sure the runner service is running and RUNNER_URL is correct."
};

const codexCliNotFoundError = {
  code: "CODEX_CLI_NOT_FOUND" as const,
  message: "Codex CLI is not installed or not available to the runner."
};

const takenLabelError = {
  code: "ACCOUNT_NAME_TAKEN",
  message: "Another account of this agent has that name. Choose a different one."
};

const invalidLabelError = {
  code: "ACCOUNT_NAME_INVALID",
  message: `Enter a name of up to ${maxAccountLabelLength} characters.`
};

const codexStatusToProviderStatus = (
  status: "NOT_STARTED" | "PENDING" | "CONNECTED" | "ERROR" | "TIMEOUT" | "CANCELLED"
): ProviderStatus => {
  switch (status) {
    case "CONNECTED":
      return "CONNECTED";
    case "PENDING":
      return "CONNECTING";
    case "ERROR":
    case "TIMEOUT":
      return "ERROR";
    case "CANCELLED":
    case "NOT_STARTED":
      return "DISCONNECTED";
  }
};

// The runner keeps the login. The database only records that there is one.
const codexLoginCredential = {
  encryptedBlob: "",
  storageMode: "LOCAL_SECRET_DIR" as const
};

const loginOf = (account: ProviderAccountRecord) => ({
  accountId: account.loginId,
  userId: account.userId
});

type RequestError = { code: string; message: string };
type Checked<T> = { error: RequestError; ok: false } | { ok: true; value: T };

/** Checks a key with its service, and returns what the store needs to keep it. */
const checkKey = async (
  provider: AiProvider,
  body: Partial<ProviderAccountRequest>,
  authSecret: string
): Promise<Checked<Required<Pick<ProviderAccountChanges, "credential" | "displayName">>>> => {
  const token = typeof body.token === "string" ? body.token.trim() : "";

  if (provider === "GITHUB") {
    const verification = await verifyGitHubToken(token);

    return verification.ok
      ? {
          ok: true,
          value: {
            credential: {
              encryptedBlob: encryptProviderCredential(token, authSecret),
              storageMode: "DB_ENCRYPTED"
            },
            displayName: verification.account.login
          }
        }
      : { error: { code: verification.code, message: verification.message }, ok: false };
  }

  const modelProvider = parseModelProvider(provider, body.modelProvider);

  if (!modelProvider) {
    return {
      error: {
        code: "MODEL_PROVIDER_INVALID",
        message: "Choose a supported model provider."
      },
      ok: false
    };
  }

  const credential = { apiKey: token, modelProvider };
  const verification = await verifyAgentKey(credential);

  return verification.ok
    ? {
        ok: true,
        value: {
          credential: {
            encryptedBlob: encryptAgentCredential(credential, authSecret),
            storageMode: "DB_ENCRYPTED"
          },
          displayName: modelProviderName(modelProvider)
        }
      }
    : { error: { code: verification.code, message: verification.message }, ok: false };
};

export const registerProviderRoutes = async (
  server: FastifyInstance,
  options: ProviderRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);
  const { providerStore, runnerClient } = options;

  const findAccount = async (userId: string, accountId: string) =>
    (await providerStore.listForUser(userId)).find(({ id }) => id === accountId);

  const sendAccountNotFound = (reply: FastifyReply) => {
    reply.code(404).send({ error: "Account not found" });
  };

  const audit = (
    request: FastifyRequest,
    action: string,
    { authMode, id, provider, userId }: ProviderAccountRecord
  ) =>
    recordAuditEvent(options.auditEventStore, request.log, {
      action,
      metadata: { accountId: id, authMode, provider },
      subjectId: provider,
      subjectType: "provider",
      userId,
      workspaceId: null
    });

  const codexLoginProblem = async (): Promise<RpcError | null> => {
    const health = await runnerClient.getHealth();

    if ("error" in health) {
      return runnerUnreachableError;
    }

    return health.codexCli.available ? null : codexCliNotFoundError;
  };

  /** Starts the sign-in of a Codex account, which the browser follows as events. */
  const startCodexLogin = async (
    request: FastifyRequest,
    account: ProviderAccountRecord,
    importLocal: boolean
  ): Promise<Checked<ProviderAccountRecord>> => {
    await audit(request, "provider.connect_started", account);
    const response = (await runnerClient.startCodexAuth?.({
      ...loginOf(account),
      importLocal
    })) ?? {
      error: {
        code: "RUNNER_UNAVAILABLE" as const,
        message: "Runner Codex auth RPC is not configured"
      }
    };

    if ("error" in response) {
      await providerStore.update(account.userId, account.id, { status: "ERROR" });
      return { error: response.error, ok: false };
    }

    if (response.status !== "CONNECTED") {
      return { ok: true, value: account };
    }

    const connected = await providerStore.update(account.userId, account.id, {
      credential: codexLoginCredential,
      status: "CONNECTED"
    });
    await audit(request, "provider.connected", account);

    return { ok: true, value: connected ?? account };
  };

  server.get(
    "/providers",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<ProvidersResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const accounts = await Promise.all(
        (await providerStore.listForUser(userId)).map(async (account) => {
          // A sign-in can finish while no browser follows it.
          if (
            account.provider !== "CODEX" ||
            accountKind(account) !== "LOGIN" ||
            (account.status !== "CONNECTING" && account.status !== "ERROR")
          ) {
            return account;
          }

          const login = await runnerClient.getCodexAuthStatus?.(loginOf(account));

          if (!login || "error" in login) {
            return account;
          }

          const status = codexStatusToProviderStatus(login.status);

          return status === account.status
            ? account
            : ((await providerStore.update(userId, account.id, {
                ...(status === "CONNECTED" ? { credential: codexLoginCredential } : {}),
                status
              })) ?? account);
        })
      );

      return {
        providers: providerCatalog.map((provider) => ({
          ...provider,
          accounts: accounts
            .filter((account) => account.provider === provider.provider)
            .map(toProviderAccount)
        }))
      };
    }
  );

  server.post<{ Params: { provider: string } }>(
    "/providers/:provider/accounts",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<ProviderAccountResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const provider = parseProvider(request.params.provider);

      if (!provider) {
        reply.code(400).send({
          error: "Unsupported provider"
        });
        return undefined;
      }

      const body = (request.body ?? {}) as Partial<ProviderAccountRequest>;
      const label = body.label ? parseLabel(body.label) : undefined;

      if (label === null) {
        reply.code(400).send({ error: invalidLabelError });
        return undefined;
      }

      const accounts = await providerStore.listForUser(userId);

      if (label && isLabelTaken(accounts, provider, label)) {
        reply.code(409).send({ error: takenLabelError });
        return undefined;
      }

      if (body.kind === "LOGIN") {
        if (provider !== "CODEX" && provider !== "CLAUDE") {
          reply.code(400).send({
            error: {
              code: "LOGIN_NOT_SUPPORTED",
              message: "This service needs a key."
            }
          });
          return undefined;
        }

        const problem = provider === "CODEX" ? await codexLoginProblem() : null;

        if (problem) {
          reply.code(502).send({ error: problem });
          return undefined;
        }

        const described = {
          // Claude Code keeps its own login in the workspace, so nothing is stored here.
          authMode: provider === "CODEX" ? ("DEVICE_AUTH" as const) : ("OAUTH_FILE" as const),
          displayName: null,
          provider
        };
        const account = await providerStore.create(userId, {
          ...described,
          label: label ?? freeLabel(accounts, described),
          status: provider === "CODEX" ? "CONNECTING" : "CONNECTED"
        });

        if (provider === "CLAUDE") {
          await audit(request, "provider.connected", account);
          return reply.code(201).send({ account: toProviderAccount(account) });
        }

        // The login of the server itself goes to the first account only. A second one would
        // be a copy of it.
        const importLocal = !accounts.some(
          (other) => other.provider === "CODEX" && accountKind(other) === "LOGIN"
        );
        const login = await startCodexLogin(request, account, importLocal);

        if (!login.ok) {
          // There is nothing to keep of an account that never started to sign in.
          await providerStore.remove(userId, account.id);
          reply.code(502).send({ error: login.error });
          return undefined;
        }

        return reply.code(201).send({ account: toProviderAccount(login.value) });
      }

      const key = await checkKey(provider, body, options.authSecret);

      if (!key.ok) {
        reply.code(400).send({ error: key.error });
        return undefined;
      }

      // Git has one host here, so a new GitHub token takes the place of the old one.
      const existing =
        provider === "GITHUB" && accounts.find((account) => account.provider === "GITHUB");
      const described = {
        authMode: "API_KEY" as const,
        displayName: key.value.displayName,
        provider
      };
      const account =
        (existing &&
          (await providerStore.update(userId, existing.id, {
            ...key.value,
            label: key.value.displayName,
            status: "CONNECTED"
          }))) ||
        (await providerStore.create(userId, {
          ...described,
          ...key.value,
          label: label ?? freeLabel(accounts, described),
          status: "CONNECTED"
        }));
      await audit(request, "provider.connected", account);

      return reply.code(201).send({ account: toProviderAccount(account) });
    }
  );

  server.post<{ Params: { id: string } }>(
    "/providers/accounts/:id/connect",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<ProviderAccountResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const account = await findAccount(userId, request.params.id);

      if (!account) {
        sendAccountNotFound(reply);
        return undefined;
      }

      if (accountKind(account) === "API_KEY") {
        const key = await checkKey(
          account.provider,
          (request.body ?? {}) as Partial<ProviderAccountRequest>,
          options.authSecret
        );

        if (!key.ok) {
          reply.code(400).send({ error: key.error });
          return undefined;
        }

        const updated = await providerStore.update(userId, account.id, {
          ...key.value,
          status: "CONNECTED"
        });

        if (!updated) {
          sendAccountNotFound(reply);
          return undefined;
        }

        await audit(request, "provider.connected", updated);
        return { account: toProviderAccount(updated) };
      }

      if (account.provider !== "CODEX") {
        // Claude Code asks for the sign-in itself, in the workspace.
        return { account: toProviderAccount(account) };
      }

      const problem = await codexLoginProblem();

      if (problem) {
        reply.code(502).send({ error: problem });
        return undefined;
      }

      const connecting = await providerStore.update(userId, account.id, {
        status: "CONNECTING"
      });

      if (!connecting) {
        sendAccountNotFound(reply);
        return undefined;
      }

      // Signing in again must ask, because the login of the server can be another account.
      const login = await startCodexLogin(request, connecting, false);

      if (!login.ok) {
        reply.code(502).send({ error: login.error });
        return undefined;
      }

      return { account: toProviderAccount(login.value) };
    }
  );

  server.put<{ Params: { id: string } }>(
    "/providers/accounts/:id",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<ProviderAccountResponse | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const label = parseLabel((request.body as { label?: unknown } | null)?.label);

      if (!label) {
        reply.code(400).send({ error: invalidLabelError });
        return undefined;
      }

      const accounts = await providerStore.listForUser(userId);
      const renamed = accounts.find(({ id }) => id === request.params.id);

      if (renamed && isLabelTaken(accounts, renamed.provider, label, renamed.id)) {
        reply.code(409).send({ error: takenLabelError });
        return undefined;
      }

      const account = await providerStore.update(userId, request.params.id, { label });

      if (!account) {
        sendAccountNotFound(reply);
        return undefined;
      }

      return { account: toProviderAccount(account) };
    }
  );

  server.delete<{ Params: { id: string } }>(
    "/providers/accounts/:id",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<{ ok: true } | undefined> => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return undefined;
      }

      const account = await findAccount(userId, request.params.id);

      if (!account) {
        sendAccountNotFound(reply);
        return undefined;
      }

      // The login goes first. Otherwise nothing would point to it after a failure.
      if (account.provider === "CODEX" && accountKind(account) === "LOGIN") {
        const response = (await runnerClient.disconnectCodexAuth?.(loginOf(account))) ?? {
          error: {
            code: "RUNNER_UNAVAILABLE" as const,
            message: "Runner Codex auth disconnect RPC is not configured"
          }
        };

        if ("error" in response) {
          reply.code(502).send({ error: response.error });
          return undefined;
        }
      }

      await providerStore.remove(userId, account.id);
      await audit(request, "provider.disconnected", account);

      return { ok: true };
    }
  );

  server.get<{ Params: { id: string } }>(
    "/providers/accounts/:id/login/events",
    {
      preHandler: authenticate
    },
    async (request, reply) => {
      const userId = currentUserId(request, reply);

      if (!userId) {
        return;
      }

      const account = await findAccount(userId, request.params.id);

      if (!account || account.provider !== "CODEX" || accountKind(account) !== "LOGIN") {
        sendAccountNotFound(reply);
        return;
      }

      if (!runnerClient.streamCodexAuthEvents) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner Codex auth event stream is not configured"
          }
        });
        return;
      }

      // Writing to the raw response skips headers set by plugins. Without the CORS
      // ones, browsers refuse the stream because the dashboard is another origin.
      reply.hijack();
      reply.raw.writeHead(200, {
        ...(reply.getHeaders() as Record<string, string | string[]>),
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "Content-Type": "text/event-stream"
      });

      const abortController = new AbortController();
      request.raw.on("close", () => abortController.abort());

      const pendingStatusUpdates: Array<Promise<unknown>> = [];
      const updateStatus = (status: "CONNECTED" | "ERROR") => {
        // Handled here: nothing awaits these promises until the stream ends.
        pendingStatusUpdates.push(
          providerStore
            .update(userId, account.id, {
              ...(status === "CONNECTED" ? { credential: codexLoginCredential } : {}),
              status
            })
            .catch((error: unknown) => {
              request.log.error({ error }, "failed to store Codex auth status");
            })
        );
      };
      const writeEvent = (event: CodexAuthEvent) => {
        if (event.type === "status") {
          if (event.status === "CONNECTED") {
            updateStatus("CONNECTED");
          }

          if (
            event.status === "ERROR" ||
            event.status === "TIMEOUT" ||
            event.status === "CANCELLED"
          ) {
            updateStatus("ERROR");
          }
        }

        reply.raw.write("event: codex-auth\n");
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      const result = await runnerClient.streamCodexAuthEvents(
        loginOf(account),
        (event) => {
          writeEvent(event);
        },
        abortController.signal
      );

      if ("error" in result && !reply.raw.closed) {
        writeEvent({
          type: "status",
          status: "ERROR",
          message: result.error.message,
          createdAt: new Date().toISOString()
        });
      }

      await Promise.all(pendingStatusUpdates);

      if (!reply.raw.closed) {
        reply.raw.end();
      }
    }
  );
};
