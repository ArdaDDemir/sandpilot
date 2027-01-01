"use client";

import { useEffect, useRef, useState } from "react";
import type {
  CodexAuthEvent,
  ProviderActionResponse,
  ProviderSummary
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

  if (body?.error?.code === "PROVIDER_NOT_IMPLEMENTED") {
    return "This provider connection flow is not implemented yet.";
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
  const [githubModalOpen, setGithubModalOpen] = useState(false);
  const [githubToken, setGithubToken] = useState("");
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

      if (provider.provider === "GITHUB" && action === "connect/start") {
        setGithubModalOpen(false);
        setGithubToken("");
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

  return (
    <>
      <section className="provider-grid" aria-label="AI providers">
        {error && !githubModalOpen ? (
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
          const isImplementedProvider =
            provider.provider === "CODEX" || provider.provider === "GITHUB";

          return (
            <article className="provider-card" key={provider.provider}>
              <div className="provider-card-header">
                <div>
                  <h2>{provider.name}</h2>
                  <p>{provider.description}</p>
                </div>
                <span className={`status status-${provider.status.toLowerCase()}`}>
                  {isImplementedProvider
                    ? statusLabels[provider.status]
                    : "Not supported yet"}
                </span>
              </div>

              <p className="provider-helper">{provider.helperText}</p>

              <div className="provider-actions">
                {canConnect && isImplementedProvider ? (
                  <button
                    disabled={isPending}
                    onClick={() => {
                      if (provider.provider === "GITHUB") {
                        setError(null);
                        setGithubModalOpen(true);
                        return;
                      }

                      runAction(provider, "connect/start");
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

      {githubModalOpen ? (
        <Modal onClose={() => setGithubModalOpen(false)} title="Connect GitHub">
            <form
              className="auth-form"
              onSubmit={(event) => {
                event.preventDefault();
                const githubProvider = providers.find(
                  (provider) => provider.provider === "GITHUB"
                );

                if (!githubProvider) {
                  return;
                }

                runAction(githubProvider, "connect/start", {
                  token: githubToken
                });
              }}
            >
              <label>
                Personal access token
                <input
                  autoComplete="off"
                  name="github-token"
                  onChange={(event) => setGithubToken(event.target.value)}
                  placeholder="github_pat_..."
                  required
                  type="password"
                  value={githubToken}
                />
              </label>
              <p className="modal-status">
                Used to clone and push over HTTPS. Create a fine-grained token limited
                to the repositories you need, with Contents set to read and write.
                Code in a workspace can observe the token while Git runs.
              </p>
              {error ? (
                <p className="form-error" role="alert">
                  {error}
                </p>
              ) : null}
              <button
                disabled={pendingProvider === "GITHUB" || githubToken.trim().length < 20}
                type="submit"
              >
                Connect GitHub
              </button>
            </form>
        </Modal>
      ) : null}
    </>
  );
}
