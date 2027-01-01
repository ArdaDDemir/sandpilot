import type { WorkspaceCard, WorkspaceResponse } from "@sandpilot/shared";
import { apiUrl, errorMessageFrom } from "../api";

export const canStart = (workspace: WorkspaceCard) =>
  Boolean(workspace.containerId) &&
  (workspace.status === "STOPPED" || workspace.status === "ERROR");

export const runLifecycleAction = async (
  workspaceId: string,
  action: "start" | "stop"
): Promise<{ workspace: WorkspaceCard } | { error: string }> => {
  try {
    const response = await fetch(`${apiUrl}/workspaces/${workspaceId}/${action}`, {
      credentials: "include",
      method: "POST"
    });
    const body: unknown = await response.json().catch(() => null);

    return response.ok
      ? (body as WorkspaceResponse)
      : { error: errorMessageFrom(body, `Failed to ${action} the workspace`) };
  } catch {
    return { error: `Failed to ${action} the workspace. The API did not respond.` };
  }
};
