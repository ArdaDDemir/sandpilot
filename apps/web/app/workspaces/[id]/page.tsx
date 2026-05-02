import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { WorkspaceResponse } from "@sandpilot/shared";
import { LogoutButton } from "../../logout-button";
import { TerminalPanel } from "./terminal-panel";

export const dynamic = "force-dynamic";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const getWorkspace = async (workspaceId: string) => {
  const cookieHeader = (await cookies()).toString();
  const response = await fetch(`${apiUrl}/workspaces/${workspaceId}`, {
    cache: "no-store",
    headers: {
      cookie: cookieHeader
    }
  });

  if (response.status === 401) {
    redirect("/login");
  }

  if (response.status === 404) {
    redirect("/workspaces");
  }

  if (!response.ok) {
    throw new Error("Failed to load workspace");
  }

  return (await response.json()) as WorkspaceResponse;
};

export default async function WorkspaceDetailPage({
  params
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { workspace } = await getWorkspace(id);

  return (
    <main className="shell">
      <section className="header dashboard-header">
        <p className="eyebrow">Workspace</p>
        <div>
          <h1>{workspace.name}</h1>
          <p>{workspace.repoUrl ?? "No repository configured"}</p>
        </div>
        <div className="header-actions">
          <Link className="text-button" href="/workspaces">
            Workspaces
          </Link>
          <LogoutButton />
        </div>
      </section>

      <section className="workspace-detail-grid" aria-label="Workspace details">
        <article className="panel">
          <span>Status</span>
          <strong>{workspace.status.toLowerCase()}</strong>
        </article>
        <article className="panel">
          <span>Repository</span>
          <strong>{workspace.repoUrl ?? "none"}</strong>
        </article>
        <article className="panel">
          <span>Default branch</span>
          <strong>{workspace.defaultBranch ?? "not detected"}</strong>
        </article>
        <article className="panel">
          <span>Container</span>
          <strong>{workspace.containerId ?? "pending"}</strong>
        </article>
      </section>

      {workspace.containerId ? (
        <TerminalPanel workspaceId={workspace.id} />
      ) : (
        <section className="terminal-panel" aria-label="Workspace terminal">
          <div className="terminal-toolbar">
            <div>
              <h2>Terminal</h2>
              <p>Container pending</p>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
