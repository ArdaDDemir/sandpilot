"use client";

import { useEffect, useState } from "react";
import type { WorkspaceNetworkResponse } from "@sandpilot/shared";
import { callApi } from "../../api";
import { AllowedHostsFields } from "../allowed-hosts-fields";
import {
  allowedHostsFrom,
  canBeAllowed,
  choiceFrom,
  withHost,
  type HostChoice
} from "../allowed-hosts-model";

export function NetworkPanel({ workspaceId }: { workspaceId: string }) {
  const [choice, setChoice] = useState<HostChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [network, setNetwork] = useState<WorkspaceNetworkResponse | null>(null);

  const path = `/workspaces/${workspaceId}/network`;

  const load = async () => {
    setError(null);
    setIsPending(true);
    const result = await callApi<WorkspaceNetworkResponse>(path, "The network could not be loaded");
    setIsPending(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setNetwork(result.value);
    // What the user is typing stays.
    setChoice((current) => current ?? choiceFrom(result.value.allowedHosts ?? ["default"]));
  };

  useEffect(() => {
    void load();
  }, [workspaceId]);

  const save = async (allowedHosts: string[], next: HostChoice, done: string) => {
    setError(null);
    setNotice("");
    setIsPending(true);
    const result = await callApi<WorkspaceNetworkResponse>(
      path,
      "The allowed hosts could not be saved",
      { body: { allowedHosts }, method: "PUT" }
    );
    setIsPending(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setChoice(next);
    setNotice(done);
    setNetwork(result.value);
  };

  /** Changes in the form that are not saved yet stay there. */
  const allow = (host: string) => {
    if (choice) {
      void save(
        [...(network?.allowedHosts ?? []), host],
        withHost(choice, host),
        `${host} is allowed now.`
      );
    }
  };

  return (
    <section aria-label="Workspace network" className="network-panel">
      <div className="files-toolbar">
        <div>
          <h2>Network</h2>
          <p>
            {!network
              ? isPending
                ? "Loading..."
                : "Not loaded"
              : !network.isLimited
                ? "This workspace reaches every address."
                : network.allowedHosts
                  ? "This workspace reaches the hosts below, and nothing else."
                  : "This workspace reaches every public host. Save a list to limit it."}
          </p>
        </div>
        <button
          className="secondary-button"
          disabled={isPending}
          onClick={() => void load()}
          type="button"
        >
          Refresh
        </button>
      </div>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {network && !network.isLimited ? (
        <p>
          A workspace gets its kind of network when it is created. To limit one, create a new
          workspace and choose its hosts there.
        </p>
      ) : null}

      {network?.isLimited && choice ? (
        <>
          <form
            className="network-form"
            onSubmit={(event) => {
              event.preventDefault();
              void save(
                allowedHostsFrom(choice),
                choice,
                "Saved. New connections use the list."
              );
            }}
          >
            <h3>Allowed hosts</h3>
            <AllowedHostsFields
              choice={choice}
              onChange={(next) => {
                setNotice("");
                setChoice(next);
              }}
            />
            <div className="provider-actions">
              <button disabled={isPending} type="submit">
                Save hosts
              </button>
              <p role="status">{notice}</p>
            </div>
          </form>

          <section className="network-blocked" aria-label="Blocked hosts">
            <h3>Blocked hosts</h3>
            {network.blockedHosts.length === 0 ? (
              <p>Nothing was blocked since the runner started.</p>
            ) : (
              <>
                <p>
                  Programs in the workspace asked for these. Allow only names that you know,
                  because an allowed host can receive your files.
                </p>
                <ul>
                  {network.blockedHosts.map((host) => (
                    <li key={host}>
                      <code>{host}</code>
                      {canBeAllowed(host) ? (
                        <button
                          aria-label={`Allow ${host}`}
                          className="tiny-button"
                          disabled={isPending}
                          onClick={() => allow(host)}
                          type="button"
                        >
                          Allow
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </>
      ) : null}
    </section>
  );
}
