import {
  agentNames,
  slugOf,
  titleFromPrompt,
  worktreeNameOf,
  type AgentSessionCard,
  type GitHubIssue
} from "@sandpilot/shared";

export const isLive = ({ status }: AgentSessionCard) =>
  status === "RUNNING" || status === "STARTING";

export const nameOf = ({ provider, title }: AgentSessionCard) =>
  title ?? `${agentNames[provider]} session`;

/** Null for the project folder. */
export const folderOf = ({ worktreePath }: AgentSessionCard) => worktreeNameOf(worktreePath);

/** The tone is the end of a status class. */
export const stateOf = ({ activity, status }: AgentSessionCard) => {
  if (status === "RUNNING") {
    return activity === "ASKING"
      ? { label: "Has a question", tone: "warning" }
      : activity === "WAITING"
        ? { label: "Waiting for you", tone: "ready" }
        : { label: "Working", tone: "running" };
  }

  return status === "STARTING"
    ? { label: "Starting", tone: "running" }
    : status === "ERROR"
      ? { label: "Did not start", tone: "error" }
      : { label: "Stopped", tone: "stopped" };
};

/** The one to open first: the newest that runs, or else the newest. */
export const firstSession = (sessions: AgentSessionCard[]) =>
  sessions.find(isLive) ?? sessions[0] ?? null;

/** The session that gets review comments about a folder, and names its pull request. */
export const sessionIn = (sessions: AgentSessionCard[], folder: string | null) =>
  firstSession(sessions.filter((session) => folderOf(session) === folder));

/** Two agents can get the same task, so a name that is taken gets a number. */
export const branchFor = (
  task: string,
  issue: Pick<GitHubIssue, "number" | "title"> | null,
  taken: string[]
) => {
  const name = issue
    ? [issue.number, slugOf(issue.title)].filter(Boolean).join("-")
    : slugOf(titleFromPrompt(task) ?? "");

  for (let count = 2, branch = name; ; count += 1) {
    if (!branch || !taken.includes(branch)) {
      return branch;
    }

    branch = `${name}-${count}`;
  }
};

export const taskFrom = ({ body, number, title, url }: GitHubIssue) =>
  [`Work on GitHub issue #${number}: ${title}`, body, url].filter(Boolean).join("\n\n");

/** The task without the text of an issue. Null when that text was edited, and is not found. */
export const taskWithout = (issue: GitHubIssue, task: string) => {
  const text = taskFrom(issue);

  return task.includes(text)
    ? task.replace(text, () => "").trim()
    : task.trim()
      ? null
      : "";
};
