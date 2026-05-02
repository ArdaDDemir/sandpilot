const safeWorkspaceIdPattern = /^[A-Za-z0-9_-]{1,80}$/;

export type WorkspaceDockerNames = {
  containerName: string;
  volumeName: string;
};

export const validateWorkspaceId = (
  workspaceId: string
): { ok: true } | { ok: false; message: string } => {
  if (!safeWorkspaceIdPattern.test(workspaceId)) {
    return {
      ok: false,
      message: "Workspace ID contains unsupported characters"
    };
  }

  return {
    ok: true
  };
};

export const createWorkspaceDockerNames = (
  workspaceId: string
): WorkspaceDockerNames => {
  const validation = validateWorkspaceId(workspaceId);

  if (!validation.ok) {
    throw new Error(validation.message);
  }

  return {
    containerName: `sandpilot_ws_${workspaceId}`,
    volumeName: `sandpilot_vol_${workspaceId}`
  };
};

