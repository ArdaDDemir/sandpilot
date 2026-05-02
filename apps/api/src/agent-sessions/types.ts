import type { AgentProvider, AgentSessionStatus } from "@sandpilot/shared";

export type AgentSessionRecord = {
  id: string;
  workspaceId: string;
  provider: AgentProvider;
  status: AgentSessionStatus;
  branchName: string | null;
  worktreePath: string | null;
  processId: string | null;
  startedAt: Date | null;
  endedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type AgentSessionStore = {
  create(input: {
    workspaceId: string;
    provider: AgentProvider;
  }): Promise<AgentSessionRecord>;
  findActiveForWorkspace(
    workspaceId: string,
    provider: AgentProvider
  ): Promise<AgentSessionRecord | null>;
  findForWorkspace(
    workspaceId: string,
    agentSessionId: string
  ): Promise<AgentSessionRecord | null>;
  listForWorkspace(workspaceId: string): Promise<AgentSessionRecord[]>;
  updateStatus(
    agentSessionId: string,
    status: AgentSessionStatus,
    data?: {
      endedAt?: Date | null;
      processId?: string | null;
      startedAt?: Date | null;
    }
  ): Promise<AgentSessionRecord>;
};
