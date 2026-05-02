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
        `${apiUrl}/providers/${provider.provider}/${action}`,
        {
          method: "POST",
          credentials: "include"
        }
      );

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(body?.error ?? "Provider action failed");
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
  );
}
