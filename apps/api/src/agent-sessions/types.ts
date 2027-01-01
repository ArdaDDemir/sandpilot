import type { AgentProvider, AgentSessionStatus } from "@sandpilot/shared";
import type { NoticeSubject } from "../notifications/types.js";

export type AgentSessionRecord = {
  id: string;
  /** Null without an account, and when it was removed. */
  accountId: string | null;
  workspaceId: string;
  provider: AgentProvider;
  status: AgentSessionStatus;
  title: string | null;
  issueNumber: number | null;
  /** Both are null for a session in the project folder. */
  branchName: string | null;
  worktreePath: string | null;
  processId: string | null;
  providerSessionId?: string | null;
  startedAt: Date | null;
  endedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type AgentSessionEventRecord = {
  createdAt: Date;
  data: string;
  stream: "STDOUT" | "STDERR" | "STDIN" | "SYSTEM";
};

export type AgentSessionStore = {
  create(
    input: Pick<
      AgentSessionRecord,
      | "accountId"
      | "branchName"
      | "issueNumber"
      | "provider"
      | "title"
      | "workspaceId"
      | "worktreePath"
    >
  ): Promise<AgentSessionRecord>;
  /** A folder has one agent at a time, whichever it is. Null means the project folder. */
  findActiveInFolder(
    workspaceId: string,
    worktreePath: string | null
  ): Promise<AgentSessionRecord | null>;
  findForWorkspace(
    workspaceId: string,
    agentSessionId: string
  ): Promise<AgentSessionRecord | null>;
  findNoticeSubject?(agentSessionId: string): Promise<NoticeSubject | null>;
  listForWorkspace(workspaceId: string): Promise<AgentSessionRecord[]>;
  listEventsForSession?(
    workspaceId: string,
    agentSessionId: string
  ): Promise<AgentSessionEventRecord[]>;
  recordEventForSession?(input: {
    agentSessionId: string;
    data: string;
    stream: "STDOUT" | "STDERR" | "STDIN" | "SYSTEM";
    workspaceId: string;
  }): Promise<void>;
  updateStatus(
    agentSessionId: string,
    status: AgentSessionStatus,
    data?: {
      accountId?: string | null;
      endedAt?: Date | null;
      processId?: string | null;
      providerSessionId?: string | null;
      startedAt?: Date | null;
    }
  ): Promise<AgentSessionRecord>;
  updateTitle(agentSessionId: string, title: string): Promise<AgentSessionRecord>;
};
