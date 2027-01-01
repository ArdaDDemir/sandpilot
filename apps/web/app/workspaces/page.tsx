import type { Metadata } from "next";
import type { WorkspacesResponse } from "@sandpilot/shared";
import { AppShell } from "../app-shell";
import { PageHeader } from "../page-header";
import { apiGet } from "../server-api";
import { WorkspaceList } from "./workspace-list";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Workspaces" };

export default async function WorkspacesPage() {
  const response = await apiGet<WorkspacesResponse>("/workspaces");

  if (!response) {
    throw new Error("Failed to load workspaces");
  }

  return (
    <AppShell active="workspaces">
      <PageHeader title="Workspaces" />
      <WorkspaceList initialWorkspaces={response.workspaces} showCreateForm />
    </AppShell>
  );
}
