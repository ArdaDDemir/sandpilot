export type AuditEventMetadata = Record<string, unknown>;

export type AuditEventRecord = {
  id: string;
  userId: string;
  workspaceId: string | null;
  action: string;
  subjectType: string;
  subjectId: string | null;
  metadata: AuditEventMetadata | null;
  createdAt: Date;
};

export type CreateAuditEventInput = {
  userId: string;
  workspaceId?: string | null;
  action: string;
  subjectType: string;
  subjectId?: string | null;
  metadata?: AuditEventMetadata | null;
};

export type AuditEventStore = {
  create(input: CreateAuditEventInput): Promise<AuditEventRecord>;
  listForWorkspace(
    userId: string,
    workspaceId: string,
    limit: number
  ): Promise<AuditEventRecord[]>;
};
