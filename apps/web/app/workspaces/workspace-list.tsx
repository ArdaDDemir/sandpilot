"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import type { WorkspaceCard, WorkspaceResponse } from "@sandpilot/shared";
import { apiUrl, errorMessageFrom } from "../api";
import { AllowedHostsFields } from "./allowed-hosts-fields";
import { allowedHostsFrom, type HostChoice } from "./allowed-hosts-model";
import { canStart, runLifecycleAction } from "./lifecycle";
import { WorkspaceStatusLabel } from "./status";

type WorkspaceListProps = {
  initialWorkspaces: WorkspaceCard[];
  showCreateForm?: boolean;
};

const defaultHosts: HostChoice = { includesDefaults: true, text: "" };

const repoLabel = (repoUrl: string | null) =>
  repoUrl?.replace(/^https:\/\//, "").replace(/\.git$/, "") ?? "No repository";

const formatUpdated = (updatedAt: string) =>
  new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date(updatedAt));

export function WorkspaceList({
  initialWorkspaces,
  showCreateForm = false
}: WorkspaceListProps) {
  const [workspaces, setWorkspaces] = useState(initialWorkspaces);
  const [name, setName] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [hosts, setHosts] = useState(defaultHosts);
  const [isLimited, setIsLimited] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const createWorkspace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setIsCreating(true);

    try {
      const response = await fetch(`${apiUrl}/workspaces`, {
        body: JSON.stringify({
          allowedHosts: isLimited ? allowedHostsFrom(hosts) : null,
          name,
          repoUrl
        }),
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        method: "POST"
      });
      const body: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setError(errorMessageFrom(body, "Failed to create the workspace"));
        return;
      }

      const { workspace } = body as WorkspaceResponse;
      setWorkspaces((current) => [workspace, ...current]);
      setName("");
      setRepoUrl("");
      setHosts(defaultHosts);
      setIsLimited(false);
    } catch {
      setError("Failed to create the workspace. The API did not respond.");
    } finally {
      setIsCreating(false);
    }
  };

  const runAction = async (workspaceId: string, action: "start" | "stop") => {
    setError(null);
    setPendingId(workspaceId);
    const result = await runLifecycleAction(workspaceId, action);
    setPendingId(null);

    if ("error" in result) {
      setError(result.error);
      return;
    }

    setWorkspaces((current) =>
      current.map((item) => (item.id === workspaceId ? result.workspace : item))
    );
  };

  return (
    <>
      {showCreateForm ? (
        <form className="create-form" onSubmit={createWorkspace}>
          <label>
            Name
            <input
              maxLength={120}
              name="name"
              onChange={(event) => setName(event.target.value)}
              required
              type="text"
              value={name}
            />
          </label>
          <label>
            Git repository (optional)
            <input
              name="repoUrl"
              onChange={(event) => setRepoUrl(event.target.value)}
              placeholder="https://github.com/org/repo.git"
              type="text"
              value={repoUrl}
            />
          </label>
          <button disabled={isCreating} type="submit">
            {isCreating ? "Creating..." : "Create workspace"}
          </button>
          <div className="create-network">
            <label className="checkbox-label">
              <input
                checked={isLimited}
                onChange={(event) => setIsLimited(event.target.checked)}
                type="checkbox"
              />
              Let it reach only the hosts that I choose
            </label>
            {isLimited ? (
              <div className="create-hosts">
                <AllowedHostsFields choice={hosts} onChange={setHosts} />
              </div>
            ) : null}
          </div>
        </form>
      ) : null}

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {workspaces.length === 0 ? (
        <div className="empty">
          <h2>No workspaces yet</h2>
          <p>
            A workspace is a container with its own files, terminal and Git checkout.{" "}
            {showCreateForm ? (
              "Name one above to start."
            ) : (
              <Link href="/workspaces">Create your first workspace</Link>
            )}
          </p>
        </div>
      ) : (
        <ul className="strips">
          {workspaces.map((workspace) => (
            <li
              className={`strip strip-${workspace.status.toLowerCase()}`}
              key={workspace.id}
            >
              <Link className="strip-name" href={`/workspaces/${workspace.id}`}>
                {workspace.name}
              </Link>
              <span className="strip-repo" title={workspace.repoUrl ?? undefined}>
                {repoLabel(workspace.repoUrl)}
              </span>
              <span>{workspace.defaultBranch ?? "No branch"}</span>
              <span>
                <WorkspaceStatusLabel status={workspace.status} />
              </span>
              <time dateTime={workspace.updatedAt}>
                {formatUpdated(workspace.updatedAt)}
              </time>
              <span className="strip-action">
                {workspace.status === "RUNNING" ? (
                  <button
                    className="secondary-button"
                    disabled={pendingId === workspace.id}
                    onClick={() => runAction(workspace.id, "stop")}
                    type="button"
                  >
                    {pendingId === workspace.id ? "Stopping..." : "Stop"}
                  </button>
                ) : canStart(workspace) ? (
                  <button
                    className="secondary-button"
                    disabled={pendingId === workspace.id}
                    onClick={() => runAction(workspace.id, "start")}
                    type="button"
                  >
                    {pendingId === workspace.id ? "Starting..." : "Start"}
                  </button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
