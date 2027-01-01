import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { WorkspaceResponse } from "@sandpilot/shared";
import { AppShell } from "../../app-shell";
import { apiGet } from "../../server-api";
import { WorkspaceView } from "./workspace-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Workspace" };

export default async function WorkspaceDetailPage({
  params
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const response = await apiGet<WorkspaceResponse>(
    `/workspaces/${encodeURIComponent(id)}`
  );

  if (!response) {
    redirect("/workspaces");
  }

  return (
    <AppShell active="workspaces">
      <WorkspaceView initialWorkspace={response.workspace} />
    </AppShell>
  );
}
