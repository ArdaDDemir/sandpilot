import type { AgentProvider, GitHubIssue } from "@sandpilot/shared";

/** What the user chose for the next session. Null stands for the suggestion. */
export type NewSessionForm = {
  account: string | null;
  agent: AgentProvider | null;
  branch: string | null;
  issue: GitHubIssue | null;
  place: "branch" | "project" | null;
};

export const emptySessionForm: NewSessionForm = {
  account: null,
  agent: null,
  branch: null,
  issue: null,
  place: null
};

/** The draft of the task, next to the drafts for the sessions. */
export const newSessionDraft = "new";

export type ChangeDraft = (key: string, change: (draft: string) => string) => void;
