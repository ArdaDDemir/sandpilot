"use client";

import { useState } from "react";
import type { ProviderActionResponse, ProviderSummary } from "@sandpilot/shared";

type ProviderCardsProps = {
  initialProviders: ProviderSummary[];
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const statusLabel = (status: ProviderSummary["status"]) => {
  return status.toLowerCase();
};

const actionErrorMessage = async (response: Response) => {
  const body = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;

  return body?.error ?? "Provider action failed";
};

export function ProviderCards({ initialProviders }: ProviderCardsProps) {
  const [providers, setProviders] = useState(initialProviders);
  const [pendingProvider, setPendingProvider] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const updateProvider = (nextProvider: ProviderSummary) => {
    setProviders((current) =>
      current.map((provider) =>
        provider.provider === nextProvider.provider ? nextProvider : provider
      )
    );
  };

  const runAction = async (
    provider: ProviderSummary,
    action: "connect/start" | "disconnect"
  ) => {
    setError(null);
    setPendingProvider(provider.provider);

    try {
      const response = await fetch(
        `${apiUrl}/providers/${provider.provider.toLowerCase()}/${action}`,
        {
          method: "POST",
          credentials: "include"
        }
      );

      if (!response.ok) {
        setError(await actionErrorMessage(response));
        return;
      }

      const body = (await response.json()) as ProviderActionResponse;
      updateProvider(body.provider);
    } finally {
      setPendingProvider(null);
    }
  };

  return (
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
  );
}
