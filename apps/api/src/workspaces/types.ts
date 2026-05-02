import type { WorkspaceStatus } from "@sandpilot/shared";

export type WorkspaceRecord = {
  id: string;
  userId: string;
  name: string;
  repoUrl: string | null;
  defaultBranch: string | null;
  containerId: string | null;
  volumeName: string | null;
  status: WorkspaceStatus;
  createdAt: Date;
  updatedAt: Date;
};

export type CreateWorkspaceInput = {
  userId: string;
  name: string;
  repoUrl: string | null;
};

export type WorkspaceStore = {
  create(input: CreateWorkspaceInput): Promise<WorkspaceRecord>;
  delete(workspaceId: string): Promise<WorkspaceRecord | null>;
  findForUser(userId: string, workspaceId: string): Promise<WorkspaceRecord | null>;
  listForUser(userId: string): Promise<WorkspaceRecord[]>;
  markError(workspaceId: string): Promise<WorkspaceRecord>;
  recordSystemEvent(workspaceId: string, data: string): Promise<void>;
  updateAfterCreate(
    workspaceId: string,
    data: {
      containerId: string;
      defaultBranch: string | null;
      volumeName: string;
      status: WorkspaceStatus;
    }
  ): Promise<WorkspaceRecord>;
  updateStatus(
    workspaceId: string,
    status: WorkspaceStatus
  ): Promise<WorkspaceRecord>;
};
