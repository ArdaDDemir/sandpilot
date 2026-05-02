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
    error?: string | { message?: string };
  } | null;

  if (typeof body?.error === "string") {
    return body.error;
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
  const codexEventSource = useRef<EventSource | null>(null);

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

    const eventSource = new EventSource(`${apiUrl}/providers/codex/connect/events`, {
      withCredentials: true
    });
    codexEventSource.current = eventSource;

    eventSource.addEventListener("codex-auth", (message) => {
      const event = JSON.parse(message.data) as CodexAuthEvent;

      if (event.type === "output") {
        setCodexLines((current) => [...current, event]);
        return;
      }

      setCodexStatus(event.message);

      if (event.status === "CONNECTED") {
        updateProviderStatus("CODEX", "CONNECTED");
        eventSource.close();
        codexEventSource.current = null;
      }

      if (event.status === "ERROR" || event.status === "TIMEOUT") {
        updateProviderStatus("CODEX", "ERROR");
        setError(event.message);
        eventSource.close();
        codexEventSource.current = null;
      }

      if (event.status === "CANCELLED") {
        updateProviderStatus("CODEX", "DISCONNECTED");
        eventSource.close();
        codexEventSource.current = null;
      }
    });

    eventSource.onerror = () => {
      eventSource.close();
      codexEventSource.current = null;
      setCodexStatus("Auth stream disconnected");
    };
  };

  const runAction = async (
    provider: ProviderSummary,
    action: "connect/start" | "disconnect"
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

      const body = (await response.json()) as ProviderActionResponse;
      updateProvider(body.provider);

      if (provider.provider === "CODEX" && action === "connect/start") {
        startCodexEvents();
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
                    disabled={isPending}
                    onClick={() => runAction(provider, "connect/start")}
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
    </>
  );
}
