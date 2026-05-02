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

type CodexModalState = {
  copied: string | null;
  error: string | null;
  isOpen: boolean;
  lines: AuthOutputLine[];
  status: "idle" | "connecting" | "connected" | "error";
  statusMessage: string | null;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const statusLabel = (status: ProviderSummary["status"]) => {
  return status.toLowerCase();
};

const extractLoginDetails = (lines: AuthOutputLine[]) => {
  const text = lines.map((line) => line.line).join("\n");
  const loginUrl = text.match(/https?:\/\/[^\s]+/)?.[0] ?? null;
  const deviceCode = text.match(/\b[A-Z0-9]{4,}(?:-[A-Z0-9]{4,})+\b/)?.[0] ?? null;

  return {
    deviceCode,
    loginUrl
  };
};

export function ProviderCards({ initialProviders }: ProviderCardsProps) {
  const [providers, setProviders] = useState(initialProviders);
  const [pendingProvider, setPendingProvider] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [codexModal, setCodexModal] = useState<CodexModalState>({
    copied: null,
    error: null,
    isOpen: false,
    lines: [],
    status: "idle",
    statusMessage: null
  });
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

  const appendCodexEvent = (event: CodexAuthEvent) => {
    if (event.type === "output") {
      setCodexModal((current) => ({
        ...current,
        lines: [
          ...current.lines,
          {
            createdAt: event.createdAt,
            line: event.line,
            stream: event.stream
          }
        ]
      }));
      return;
    }

    if (event.status === "CONNECTED") {
      updateProviderStatus("CODEX", "CONNECTED");
      setPendingProvider(null);
      codexEventSource.current?.close();
      codexEventSource.current = null;
      setCodexModal((current) => ({
        ...current,
        status: "connected",
        statusMessage: event.message
      }));
      return;
    }

    if (
      event.status === "ERROR" ||
      event.status === "TIMEOUT" ||
      event.status === "CANCELLED"
    ) {
      updateProviderStatus("CODEX", event.status === "CANCELLED" ? "DISCONNECTED" : "ERROR");
      setPendingProvider(null);
      codexEventSource.current?.close();
      codexEventSource.current = null;
      setCodexModal((current) => ({
        ...current,
        error: event.message,
        status: "error",
        statusMessage: event.message
      }));
      return;
    }

    setCodexModal((current) => ({
      ...current,
      status: "connecting",
      statusMessage: event.message
    }));
  };

  const startCodexEvents = () => {
    codexEventSource.current?.close();

    const eventSource = new EventSource(`${apiUrl}/providers/codex/connect/events`, {
      withCredentials: true
    });

    codexEventSource.current = eventSource;

    eventSource.addEventListener("codex-auth", (message) => {
      appendCodexEvent(JSON.parse(message.data) as CodexAuthEvent);
    });

    eventSource.onerror = () => {
      eventSource.close();
      codexEventSource.current = null;
      setPendingProvider(null);
      setCodexModal((current) => {
        if (current.status === "connected") {
          return current;
        }

        return {
          ...current,
          error: "Lost connection to the Codex auth stream.",
          status: "error",
          statusMessage: "Auth stream disconnected"
        };
      });
    };
  };

  const startCodexConnect = async (provider: ProviderSummary) => {
    setError(null);
    setPendingProvider(provider.provider);
    setCodexModal({
      copied: null,
      error: null,
      isOpen: true,
      lines: [],
      status: "connecting",
      statusMessage: "Starting Codex device auth"
    });

    try {
      const response = await fetch(
        `${apiUrl}/providers/${provider.provider}/connect/start`,
        {
          method: "POST",
          credentials: "include"
        }
      );

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string | { message?: string };
        } | null;
        const message =
          typeof body?.error === "string"
            ? body.error
            : body?.error?.message ?? "Codex auth failed to start";
        setPendingProvider(null);
        setCodexModal((current) => ({
          ...current,
          error: message,
          status: "error",
          statusMessage: message
        }));
        return;
      }

      const body = (await response.json()) as ProviderActionResponse;
      updateProvider(body.provider);
      startCodexEvents();
      setPendingProvider(null);
    } catch (actionError) {
      const message =
        actionError instanceof Error ? actionError.message : "Codex auth failed to start";
      setPendingProvider(null);
      setCodexModal((current) => ({
        ...current,
        error: message,
        status: "error",
        statusMessage: message
      }));
    }
  };

  const runAction = async (
    provider: ProviderSummary,
    action: "connect/start" | "disconnect"
  ) => {
    if (provider.provider === "CODEX" && action === "connect/start") {
      await startCodexConnect(provider);
      return;
    }

    if (
      provider.provider === "CODEX" &&
      action === "disconnect" &&
      !window.confirm("Disconnect Codex and remove the local auth files for this user?")
    ) {
      return;
    }

    setError(null);
    setPendingProvider(provider.provider);

    try {
      const response = await fetch(
        `${apiUrl}/providers/${provider.provider}/${action}`,
        {
          method: "POST",
          credentials: "include"
        }
      );

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string | { message?: string };
        } | null;
        setError(
          typeof body?.error === "string"
            ? body.error
            : body?.error?.message ?? "Provider action failed"
        );
        return;
      }

      const body = (await response.json()) as ProviderActionResponse;
      updateProvider(body.provider);
    } finally {
      setPendingProvider(null);
    }
  };

  const cancelCodexConnect = async () => {
    codexEventSource.current?.close();
    codexEventSource.current = null;

    const codexProvider = providers.find((provider) => provider.provider === "CODEX");

    if (codexProvider) {
      await runAction(codexProvider, "disconnect");
    }

    setCodexModal((current) => ({
      ...current,
      isOpen: false
    }));
  };

  const closeCodexModal = () => {
    if (codexModal.status !== "connecting") {
      codexEventSource.current?.close();
      codexEventSource.current = null;
    }

    setCodexModal((current) => ({
      ...current,
      isOpen: false
    }));
  };

  const copyAuthText = async (label: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCodexModal((current) => ({
      ...current,
      copied: label
    }));
  };

  const codexDetails = extractLoginDetails(codexModal.lines);

  return (
    <>
      <section className="provider-grid" aria-label="AI providers">
        {error ? <p className="form-error provider-error">{error}</p> : null}

        {providers.map((provider) => {
          const isPending = pendingProvider === provider.provider;
          const isConnected = provider.status === "CONNECTED";
          const isConnecting = provider.status === "CONNECTING";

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

              <div className="provider-actions">
                <button
                  disabled={isPending || isConnecting}
                  onClick={() => runAction(provider, "connect/start")}
                  type="button"
                >
                  {isConnecting ? "Connecting" : "Connect"}
                </button>

                {isConnected ? (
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

      {codexModal.isOpen ? (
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
              <span className={`status-pill status-${codexModal.status}`}>
                {codexModal.status}
              </span>
            </div>

            {codexModal.statusMessage ? (
              <p className="modal-status">{codexModal.statusMessage}</p>
            ) : null}

            <div className="auth-details">
              <div>
                <span>Login URL</span>
                <strong>{codexDetails.loginUrl ?? "Waiting for Codex CLI output"}</strong>
              </div>
              <button
                className="secondary-button"
                disabled={!codexDetails.loginUrl}
                onClick={() =>
                  codexDetails.loginUrl
                    ? copyAuthText("url", codexDetails.loginUrl)
                    : undefined
                }
                type="button"
              >
                {codexModal.copied === "url" ? "Copied" : "Copy URL"}
              </button>
              <div>
                <span>Device code</span>
                <strong>{codexDetails.deviceCode ?? "Waiting"}</strong>
              </div>
              <button
                className="secondary-button"
                disabled={!codexDetails.deviceCode}
                onClick={() =>
                  codexDetails.deviceCode
                    ? copyAuthText("code", codexDetails.deviceCode)
                    : undefined
                }
                type="button"
              >
                {codexModal.copied === "code" ? "Copied" : "Copy Code"}
              </button>
            </div>

            {codexModal.error ? (
              <p className="form-error">{codexModal.error}</p>
            ) : null}

            <div className="terminal-output" aria-live="polite">
              {codexModal.lines.length > 0 ? (
                codexModal.lines.map((line, index) => (
                  <p className={`stream-${line.stream}`} key={`${line.createdAt}-${index}`}>
                    {line.line}
                  </p>
                ))
              ) : (
                <p>Waiting for safe Codex CLI output...</p>
              )}
            </div>

            <div className="modal-actions">
              {codexModal.status === "connecting" ? (
                <button
                  className="secondary-button"
                  disabled={pendingProvider === "CODEX"}
                  onClick={cancelCodexConnect}
                  type="button"
                >
                  Cancel
                </button>
              ) : null}
              <button onClick={closeCodexModal} type="button">
                {codexModal.status === "connected" ? "Done" : "Close"}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
