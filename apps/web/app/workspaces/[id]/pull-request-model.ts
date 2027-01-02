import {
  maxAgentPromptLength,
  type PullRequestCheck,
  type PullRequestStatus,
  type PullRequestThread
} from "@sandpilot/shared";

export type FailedCheck = {
  check: PullRequestCheck;
  /** Null when GitHub has no log that can be read. */
  log: string | null;
};

const count = (amount: number, word: string) => (amount > 0 ? [`${amount} ${word}`] : []);

export const checksSummary = (checks: PullRequestCheck[]) => {
  const amount = (state: PullRequestCheck["state"]) =>
    checks.filter((check) => check.state === state).length;

  return [
    ...count(amount("FAILED"), "failed"),
    ...count(amount("PENDING"), "running"),
    ...count(amount("PASSED"), "passed"),
    ...count(amount("SKIPPED"), "skipped")
  ].join(", ");
};

/** The same check can run for several events, so its name alone is not enough. */
export const checkKey = ({ jobId, name, url }: PullRequestCheck) =>
  `check:${jobId ?? url ?? name}`;

export const threadKey = ({ id }: PullRequestThread) => `thread:${id}`;

export const isTrusted = ({ comments }: PullRequestThread) =>
  comments.every(({ authorIsTrusted }) => authorIsTrusted);

/** What the agent most likely has to do. The user chooses the rest. */
export const isSuggested = (thread: PullRequestThread) =>
  isTrusted(thread) && thread.path !== null && !thread.isOutdated;

export const placeOf = ({ line, path }: PullRequestThread) =>
  path === null ? null : line === null ? path : `${path}:${line}`;

const quote = (text: string) =>
  text
    .split("\n")
    .map((line) => `   > ${line}`.trimEnd())
    .join("\n");

/** The last whole lines that fit. */
const endOf = (text: string, maxLength: number) =>
  text.length <= maxLength
    ? text
    : maxLength <= 0
      ? ""
      : text.slice(-maxLength).replace(/^[^\n]*(?:\n|$)/, "");

/** All logs together get what the rest of the message leaves free. */
export const pullRequestPromptFor = (
  pullRequest: Pick<PullRequestStatus, "number" | "title">,
  checks: FailedCheck[],
  threads: PullRequestThread[]
) => {
  const withoutLogs = promptFor(
    pullRequest,
    checks.map(({ check }) => ({ check, log: null })),
    threads
  );
  const logs = checks.filter(({ log }) => log).length;
  const share = Math.floor((maxAgentPromptLength - withoutLogs.length) / logs) - 30;

  return promptFor(
    pullRequest,
    checks.map(({ check, log }) => ({
      check,
      log: log ? endOf(quote(log), share) || null : null
    })),
    threads
  );
};

/** Everything from GitHub is quoted, so that the agent can tell it from the request. */
const promptFor = (
  { number, title }: Pick<PullRequestStatus, "number" | "title">,
  /** With logs that are quoted already. */
  checks: FailedCheck[],
  threads: PullRequestThread[]
) => {
  const checkItems = checks.map(({ check, log }) =>
    [
      `The check "${check.name}" failed.${log ? " The end of its log:" : ""}`,
      ...(log ? [log] : check.url ? [`   ${check.url}`] : [])
    ].join("\n")
  );
  const threadItems = threads.map((thread) =>
    [
      `${placeOf(thread) ?? "Comment on the pull request"}${
        thread.isOutdated ? " (the code has changed since)" : ""
      }`,
      ...thread.comments.map(
        ({ author, body }) => `   ${author ?? "Someone"} wrote:\n${quote(body)}`
      )
    ].join("\n")
  );

  return [
    `Please fix the following on pull request #${number} (${title}). Commit the result, and leave the push to me.`,
    ...[...checkItems, ...threadItems].map((item, index) => `${index + 1}. ${item}`)
  ].join("\n\n");
};
