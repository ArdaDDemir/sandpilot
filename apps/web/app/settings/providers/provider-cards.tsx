"use client";

import { useEffect, useRef, useState } from "react";
import {
  agentModelProviders,
  type CodexAuthEvent,
  type ProviderActionResponse,
  type ProviderSummary
} from "@sandpilot/shared";
import { apiUrl } from "../../api";
import { Modal } from "../../modal";

type ProviderCardsProps = {
  initialProviders: ProviderSummary[];
};

type AuthOutputLine = {
  createdAt: string;
  line: string;
  stream: "stdout" | "stderr";
};

type KeyProvider = Exclude<ProviderSummary["provider"], "CODEX">;

const keyForms: Record<
  KeyProvider,
  { help: string; label: string; placeholder: string }
> = {
  CLAUDE: {
    help: "Create a key in the Claude Console. Usage is billed to that key. To use a Claude subscription instead, skip this step, start a Claude Code session, and sign in there.",
    label: "Anthropic API key",
    placeholder: "sk-ant-api..."
  },
  GITHUB: {
    help: "Used to clone and push over HTTPS and to open pull requests. Create a fine-grained token limited to the repositories you need, with Contents and Pull requests set to read and write. The token stays outside your workspaces.",
    label: "Personal access token",
    placeholder: "github_pat_..."
  },
  OPENCODE: {
    help: "Sessions use only the provider you choose here. Usage is billed to this key.",
    label: "API key",
    placeholder: ""
  }
};

const statusLabels: Record<ProviderSummary["status"], string> = {
  CONNECTED: "Connected",
  CONNECTING: "Connecting",
  DISCONNECTED: "Not connected",
  ERROR: "Error"
};

const actionErrorMessage = async (response: Response) => {
  const body = (await response.json().catch(() => null)) as {
    error?: string | { code?: string; message?: string };
  } | null;

  if (typeof body?.error === "string") {
    return body.error;
  }

  if (body?.error?.code === "RUNNER_UNREACHABLE") {
    return "Sandpilot runner is not reachable. Make sure the runner service is running and RUNNER_URL is correct.";
  }

  if (body?.error?.code === "CODEX_CLI_NOT_FOUND") {
    return "Codex CLI is not installed or not available to the runner.";
  }

  if (body?.error?.code === "GITHUB_TOKEN_INVALID") {
    return "GitHub rejected this token. Check that it is valid and active.";
  }

  if (body?.error?.code === "GITHUB_UNREACHABLE") {
    return "GitHub could not be reached from the API service.";
  }

  return body?.error?.message ?? "Provider action failed";
};

export function ProviderCards({ initialProviders }: ProviderCardsProps) {
  const [providers, setProviders] = useState(initialProviders);
  const [pendingProvider, setPendingProvider] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [codexModalOpen, setCodexModalOpen] = useState(false);
  const [codexLines, setCodexLines] = useState<AuthOutputLine[]>([]);
  const [codexStatus, setCodexStatus] = useState("Idle");
  const [keyProvider, setKeyProvider] = useState<KeyProvider | null>(null);
  const [modelProvider, setModelProvider] = useState<string>(agentModelProviders[0].id);
  const [token, setToken] = useState("");
  const codexEventSource = useRef<EventSource | null>(null);
  const codexSawEvent = useRef(false);
  const codexFinalStatus = useRef(false);

  useEffect(() => {
    return () => {
      codexEventSource.current?.close();
    };
  }, []);

  const updateProvider = (nextProvider: ProviderSummary) => {
    setProviders((current) =>
      current.map((provider) =>
        provider.provider === nextProvider.provider ? nextProvider : provider
      )
    );
  };

  const updateProviderStatus = (
    providerName: ProviderSummary["provider"],
    status: ProviderSummary["status"]
  ) => {
    setProviders((current) =>
      current.map((provider) =>
        provider.provider === providerName
          ? {
              ...provider,
              status
            }
          : provider
      )
    );
  };

  const startCodexEvents = () => {
    codexEventSource.current?.close();
    codexSawEvent.current = false;
    codexFinalStatus.current = false;

    const eventSource = new EventSource(`${apiUrl}/providers/codex/connect/events`, {
      withCredentials: true
    });
    codexEventSource.current = eventSource;

    eventSource.addEventListener("codex-auth", (message) => {
      codexSawEvent.current = true;
      const event = JSON.parse(message.data) as CodexAuthEvent;

      if (event.type === "output") {
        setCodexLines((current) => [...current, event]);
        return;
      }

      setCodexStatus(event.message);

      if (event.status === "CONNECTED") {
        codexFinalStatus.current = true;
        updateProviderStatus("CODEX", "CONNECTED");
        eventSource.close();
        codexEventSource.current = null;
      }

      if (event.status === "ERROR" || event.status === "TIMEOUT") {
        codexFinalStatus.current = true;
        updateProviderStatus("CODEX", "ERROR");
        setError(event.message);
        eventSource.close();
        codexEventSource.current = null;
      }

      if (event.status === "CANCELLED") {
        codexFinalStatus.current = true;
        updateProviderStatus("CODEX", "DISCONNECTED");
        eventSource.close();
        codexEventSource.current = null;
      }
    });

    eventSource.onerror = () => {
      eventSource.close();
      codexEventSource.current = null;

      if (!codexFinalStatus.current) {
        setCodexStatus(
          codexSawEvent.current
            ? "Auth stream closed before Codex returned a final status"
            : "Auth stream disconnected before any Codex output was received"
        );
      }
    };
  };

  const closeKeyForm = () => {
    setKeyProvider(null);
    setToken("");
    setError(null);
  };

  const runAction = async (
    provider: ProviderSummary,
    action: "connect/start" | "disconnect",
    requestBody?: unknown
  ) => {
    setError(null);
    setPendingProvider(provider.provider);

    if (provider.provider === "CODEX" && action === "connect/start") {
      setCodexLines([]);
      setCodexStatus("Starting Codex device auth");
      setCodexModalOpen(true);
    }

    try {
      const response = await fetch(
        `${apiUrl}/providers/${provider.provider.toLowerCase()}/${action}`,
        {
          body: requestBody ? JSON.stringify(requestBody) : undefined,
          headers: requestBody
            ? {
                "Content-Type": "application/json"
              }
            : undefined,
          method: "POST",
          credentials: "include"
        }
      );

      if (!response.ok) {
        const message = await actionErrorMessage(response);
        setError(message);

        if (provider.provider === "CODEX") {
          setCodexStatus(message);
        }

        return;
      }

      const responseBody = (await response.json()) as ProviderActionResponse;
      updateProvider(responseBody.provider);

      if (provider.provider === "CODEX" && action === "connect/start") {
        if (responseBody.provider.status === "CONNECTED") {
          setCodexStatus("Connected using existing local Codex login");
          codexFinalStatus.current = true;
        } else {
          startCodexEvents();
        }
      }

      if (provider.provider !== "CODEX" && action === "connect/start") {
        closeKeyForm();
      }
    } catch {
      const message = "The API did not respond. Check that it is running.";
      setError(message);

      if (provider.provider === "CODEX") {
        setCodexStatus(message);
      }
    } finally {
      setPendingProvider(null);
    }
  };

  const keySummary = providers.find((item) => item.provider === keyProvider);

  return (
    <>
      <section className="provider-grid" aria-label="AI providers">
        {error && !keyProvider ? (
          <p className="form-error provider-error" role="alert">
            {error}
          </p>
        ) : null}

        {providers.map((provider) => {
          const isPending = pendingProvider === provider.provider;
          const isConnected = provider.status === "CONNECTED";
          const isConnecting = provider.status === "CONNECTING";
          const canConnect = provider.status === "DISCONNECTED" || provider.status === "ERROR";
          const canDisconnect = isConnected || isConnecting;

          return (
            <article className="provider-card" key={provider.provider}>
              <div className="provider-card-header">
                <div>
                  <h2>{provider.name}</h2>
                  <p>{provider.description}</p>
                </div>
                <span className={`status status-${provider.status.toLowerCase()}`}>
                  {statusLabels[provider.status]}
                </span>
              </div>

              <p className="provider-helper">
                {isConnected && provider.displayName
                  ? `Connected with ${provider.displayName}.`
                  : provider.helperText}
              </p>

              <div className="provider-actions">
                {canConnect ? (
                  <button
                    disabled={isPending}
                    onClick={() => {
                      if (provider.provider === "CODEX") {
                        runAction(provider, "connect/start");
                        return;
                      }

                      setError(null);
                      setToken("");
                      setKeyProvider(provider.provider);
                    }}
                    type="button"
                  >
                    Connect
                  </button>
                ) : null}

                {canDisconnect ? (
                  <button
                    className="secondary-button"
                    disabled={isPending}
                    onClick={() => runAction(provider, "disconnect")}
                    type="button"
                  >
                    Disconnect
                  </button>
                ) : null}
              </div>
            </article>
          );
        })}
      </section>

      {codexModalOpen ? (
        <Modal onClose={() => setCodexModalOpen(false)} title="Connect Codex">
            <p className="modal-status">{codexStatus}</p>
            <div className="terminal-output" aria-live="polite">
              {codexLines.length > 0 ? (
                codexLines.map((line, index) => (
                  <p className={`stream-${line.stream}`} key={`${line.createdAt}-${index}`}>
                    {line.line}
                  </p>
                ))
              ) : (
                <p>Waiting for output from the Codex CLI...</p>
              )}
            </div>
        </Modal>
      ) : null}

      {keySummary && keyProvider ? (
        <Modal onClose={closeKeyForm} title={`Connect ${keySummary.name}`}>
            <form
              className="auth-form"
              onSubmit={(event) => {
                event.preventDefault();
                runAction(keySummary, "connect/start", {
                  ...(keyProvider === "OPENCODE" ? { modelProvider } : {}),
                  token
                });
              }}
            >
              {keyProvider === "OPENCODE" ? (
                <label>
                  Model provider
                  <select
                    name="model-provider"
                    onChange={(event) => setModelProvider(event.target.value)}
                    value={modelProvider}
                  >
                    {agentModelProviders.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label>
                {keyForms[keyProvider].label}
                <input
                  autoComplete="off"
                  name="token"
                  onChange={(event) => setToken(event.target.value)}
                  placeholder={keyForms[keyProvider].placeholder}
                  required
                  type="password"
                  value={token}
                />
              </label>
              <p className="modal-status">{keyForms[keyProvider].help}</p>
              {keyProvider === "GITHUB" ? null : (
                <p className="modal-status">
                  The key stays outside your workspaces. Code in a workspace can use it while a
                  session runs, but cannot read it.
                </p>
              )}
              {error ? (
                <p className="form-error" role="alert">
                  {error}
                </p>
              ) : null}
              <button
                disabled={pendingProvider === keyProvider || token.trim().length < 16}
                type="submit"
              >
                Connect {keySummary.name}
              </button>
            </form>
        </Modal>
      ) : null}
    </>
  );
}
