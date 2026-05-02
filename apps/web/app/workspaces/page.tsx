import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { WorkspacesResponse } from "@sandpilot/shared";
import { LogoutButton } from "../logout-button";
import { WorkspaceList } from "./workspace-list";

export const dynamic = "force-dynamic";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const getWorkspaces = async () => {
  const cookieHeader = (await cookies()).toString();
  const response = await fetch(`${apiUrl}/workspaces`, {
    cache: "no-store",
    headers: {
      cookie: cookieHeader
    }
  });

  if (response.status === 401) {
    redirect("/login");
  }

  if (!response.ok) {
    throw new Error("Failed to load workspaces");
  }

  return (await response.json()) as WorkspacesResponse;
};

export default async function WorkspacesPage() {
  const { workspaces } = await getWorkspaces();

  return (
    <main className="shell">
      <section className="header dashboard-header">
        <p className="eyebrow">Workspaces</p>
        <div>
          <h1>Workspaces</h1>
          <p>Create and control Docker-backed coding workspaces.</p>
        </div>
        <div className="header-actions">
          <Link className="text-button" href="/dashboard">
            Dashboard
          </Link>
          <Link className="text-button" href="/settings/providers">
            Providers
          </Link>
          <LogoutButton />
        </div>
      </section>

      <WorkspaceList initialWorkspaces={workspaces} />
    </main>
  );
}

