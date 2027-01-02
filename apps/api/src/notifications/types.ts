import type { AgentProvider, WorkspaceStatus } from "@sandpilot/shared";

export type PushSubscriptionRecord = {
  auth: string;
  endpoint: string;
  p256dh: string;
};

export type PushSubscriptionStore = {
  delete(userId: string, endpoint: string): Promise<void>;
  listForUser(userId: string): Promise<PushSubscriptionRecord[]>;
  /** An endpoint belongs to one browser, so a new account there takes it over. */
  save(userId: string, subscription: PushSubscriptionRecord): Promise<void>;
};

export type NoticeSubject = {
  branchName: string | null;
  provider: AgentProvider;
  userId: string;
  workspaceId: string;
  workspaceName: string;
  workspaceStatus: WorkspaceStatus;
};

/** What the service worker of the dashboard receives. */
export type PushMessage = {
  body: string;
  tag: string;
  title: string;
  /** A path of the dashboard. */
  url: string;
};
