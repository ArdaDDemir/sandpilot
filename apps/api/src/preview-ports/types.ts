import type { PreviewPortStatus } from "@sandpilot/shared";

export type PreviewPortRecord = {
  id: string;
  workspaceId: string;
  internalPort: number;
  hostname: string | null;
  status: PreviewPortStatus;
  createdAt: Date;
  updatedAt: Date;
};

export type PreviewPortWithContainerRecord = PreviewPortRecord & {
  containerId: string | null;
};

export type CreatePreviewPortInput = {
  workspaceId: string;
  internalPort: number;
  hostname: string | null;
  status: PreviewPortStatus;
};

export type PreviewPortStore = {
  create(input: CreatePreviewPortInput): Promise<PreviewPortRecord>;
  deleteForWorkspace(
    workspaceId: string,
    previewPortId: string
  ): Promise<PreviewPortRecord | null>;
  findForUser(
    userId: string,
    previewPortId: string
  ): Promise<PreviewPortWithContainerRecord | null>;
  listForWorkspace(workspaceId: string): Promise<PreviewPortRecord[]>;
};
