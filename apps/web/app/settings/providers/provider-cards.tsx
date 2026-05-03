"use client";

import { useEffect, useRef, useState } from "react";
import type {
  CodexAuthEvent,
  ProviderActionResponse,
  ProviderSummary
} from "@sandpilot/shared";

type ProviderCardsProps = {
  initialProviders: ProviderSummary[];
};

type AuthOutputLine = {
  createdAt: string;
  line: string;
  stream: "stdout" | "stderr";
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const statusLabel = (status: ProviderSummary["status"]) => {
  return status.toLowerCase();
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
    } finally {
      setPendingProvider(null);
    }
  };

  return (
    <>
      <section className="provider-grid" aria-label="AI providers">
        {error ? <p className="form-error provider-error">{error}</p> : null}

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
                <span className={`status-pill status-${provider.status.toLowerCase()}`}>
                  {statusLabel(provider.status)}
                </span>
              </div>

              <p className="provider-helper">{provider.helperText}</p>

              <div className="provider-actions">
                {canConnect ? (
                  <button
                    disabled={isPending || !isImplementedProvider}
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
                    {isImplementedProvider ? "Connect" : "Coming soon"}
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
        <div className="modal-backdrop" role="presentation">
          <section
            aria-labelledby="codex-auth-title"
            aria-modal="true"
            className="auth-modal"
            role="dialog"
          >
            <div className="modal-header">
              <div>
                <p className="eyebrow">Codex</p>
                <h2 id="codex-auth-title">Device Auth</h2>
              </div>
              <button
                className="secondary-button"
                onClick={() => setCodexModalOpen(false)}
                type="button"
              >
                Close
              </button>
            </div>
            <p className="modal-status">{codexStatus}</p>
            <div className="terminal-output" aria-live="polite">
              {codexLines.length > 0 ? (
                codexLines.map((line, index) => (
                  <p className={`stream-${line.stream}`} key={`${line.createdAt}-${index}`}>
                    {line.line}
                  </p>
                ))
              ) : (
                <p>Waiting for safe Codex CLI output...</p>
              )}
            </div>
          </section>
        </div>
      ) : null}

      {githubModalOpen ? (
        <div className="modal-backdrop" role="presentation">
          <section
            aria-labelledby="github-auth-title"
            aria-modal="true"
            className="auth-modal"
            role="dialog"
          >
            <div className="modal-header">
              <div>
                <p className="eyebrow">GitHub</p>
                <h2 id="github-auth-title">Personal Access Token</h2>
              </div>
              <button
                className="secondary-button"
                onClick={() => setGithubModalOpen(false)}
                type="button"
              >
                Close
              </button>
            </div>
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
                GitHub token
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
                Sandpilot verifies the token with GitHub, stores it encrypted, and
                never sends it back to the browser.
              </p>
              <button
                disabled={pendingProvider === "GITHUB" || githubToken.trim().length < 20}
                type="submit"
              >
                Connect GitHub
              </button>
            </form>
          </section>
        </div>
      ) : null}
    </>
  );
}
