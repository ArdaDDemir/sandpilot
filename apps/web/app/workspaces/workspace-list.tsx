"use client";

import type { FormEvent } from "react";
import { useState } from "react";
import Link from "next/link";
import type { WorkspaceCard, WorkspaceResponse } from "@sandpilot/shared";

type WorkspaceListProps = {
  initialWorkspaces: WorkspaceCard[];
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const actionErrorMessage = async (response: Response) => {
  const body = (await response.json().catch(() => null)) as {
    error?: string | { message?: string };
  } | null;

  if (typeof body?.error === "string") {
    return body.error;
  }

  return body?.error?.message ?? "Workspace action failed";
};

export function WorkspaceList({ initialWorkspaces }: WorkspaceListProps) {
  const [workspaces, setWorkspaces] = useState(initialWorkspaces);
  const [name, setName] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upsertWorkspace = (nextWorkspace: WorkspaceCard) => {
    setWorkspaces((current) => {
      const existing = current.some((workspace) => workspace.id === nextWorkspace.id);

      if (!existing) {
        return [nextWorkspace, ...current];
      }

      return current.map((workspace) =>
        workspace.id === nextWorkspace.id ? nextWorkspace : workspace
      );
    });
  };

  const createWorkspace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setIsCreating(true);

    try {
      const response = await fetch(`${apiUrl}/workspaces`, {
        body: JSON.stringify({
          name,
          repoUrl
        }),
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        method: "POST"
      });

      if (!response.ok) {
        setError(await actionErrorMessage(response));
        return;
      }

      const body = (await response.json()) as WorkspaceResponse;
      upsertWorkspace(body.workspace);
      setName("");
      setRepoUrl("");
    } finally {
      setIsCreating(false);
    }
  };

  const runLifecycleAction = async (
    workspace: WorkspaceCard,
    action: "start" | "stop"
  ) => {
    setError(null);
    setPendingId(workspace.id);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspace.id}/${action}`,
        {
          credentials: "include",
          method: "POST"
        }
      );

      if (!response.ok) {
        setError(await actionErrorMessage(response));
        return;
      }

      const body = (await response.json()) as WorkspaceResponse;
      upsertWorkspace(body.workspace);
    } finally {
      setPendingId(null);
    }
  };

  return (
    <section className="workspace-manager" aria-label="Workspace manager">
      <form className="workspace-form" onSubmit={createWorkspace}>
        <h2>Create Workspace</h2>
        <label>
          Name
          <input
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            required
            type="text"
            value={name}
          />
        </label>
        <label>
          Repository URL
          <input
            onChange={(event) => setRepoUrl(event.target.value)}
            placeholder="https://github.com/org/repo.git or git@github.com:org/repo.git"
            type="text"
            value={repoUrl}
          />
        </label>
        {error ? <p className="form-error">{error}</p> : null}
        <button disabled={isCreating} type="submit">
          Create Workspace
        </button>
      </form>

      <div className="workspace-card-grid">
        {workspaces.length === 0 ? (
          <article className="workspace-empty">
            <h2>No workspaces yet</h2>
            <p>Create a workspace to start a Docker-backed coding environment.</p>
          </article>
        ) : (
          workspaces.map((workspace) => {
            const isPending = pendingId === workspace.id;
            const canStart =
              workspace.status === "STOPPED" || workspace.status === "ERROR";
            const canStop = workspace.status === "RUNNING";

            return (
              <article className="workspace-card" key={workspace.id}>
                <div className="workspace-card-header">
                  <div>
                    <h2>{workspace.name}</h2>
                    <p>{workspace.repoUrl ?? "No repository configured"}</p>
                  </div>
                  <span className={`status-pill status-${workspace.status.toLowerCase()}`}>
                    {workspace.status.toLowerCase()}
                  </span>
                </div>
                <div className="workspace-meta">
                  <span>{workspace.defaultBranch ?? "Branch not detected"}</span>
                  <span>{workspace.containerId ?? "Container pending"}</span>
                  <span>{workspace.volumeName ?? "Volume pending"}</span>
                </div>
                <div className="provider-actions">
                  <Link className="text-button" href={`/workspaces/${workspace.id}`}>
                    Details
                  </Link>
                  {canStart ? (
                    <button
                      disabled={isPending}
                      onClick={() => runLifecycleAction(workspace, "start")}
                      type="button"
                    >
                      Start
                    </button>
                  ) : null}
                  {canStop ? (
                    <button
                      className="secondary-button"
                      disabled={isPending}
                      onClick={() => runLifecycleAction(workspace, "stop")}
                      type="button"
                    >
                      Stop
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
