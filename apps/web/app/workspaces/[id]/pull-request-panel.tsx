"use client";

import { useEffect, useRef, useState } from "react";
import type {
  PullRequestStatus,
  WorkspaceCheckLogResponse,
  WorkspacePullRequestStatusResponse
} from "@sandpilot/shared";
import { callApi } from "../../api";
import { Markdown } from "./markdown";
import { createPoller } from "./poller";
import {
  checkKey,
  checksSummary,
  isSuggested,
  isTrusted,
  placeOf,
  pullRequestPromptFor,
  threadKey
} from "./pull-request-model";

const runningMs = 15_000;
const idleMs = 60_000;

const stateLabel = ({ hasConflicts, isDraft, state }: PullRequestStatus) =>
  state === "MERGED"
    ? { label: "Merged", tone: "ready" }
    : state === "CLOSED"
      ? { label: "Closed", tone: "stopped" }
      : hasConflicts
        ? { label: "Has conflicts", tone: "error" }
        : isDraft
          ? { label: "Draft", tone: "stopped" }
          : { label: "Open", tone: "running" };

type PullRequestPanelProps = {
  /** The folder of an agent, or null for the project folder. */
  folder: string | null;
  onSend: (prompt: string) => void;
  /** Changes when Git commands ran. */
  revision: number;
  workspaceId: string;
};

/** Follows the pull request of the current branch. Shows nothing when there is none. */
export function PullRequestPanel({
  folder,
  onSend,
  revision,
  workspaceId
}: PullRequestPanelProps) {
  /** What the user changed. Everything else follows the suggestion. */
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [pullRequest, setPullRequest] = useState<PullRequestStatus | null>(null);
  const poller = useRef<ReturnType<typeof createPoller> | null>(null);

  useEffect(() => {
    let isCurrent = true;
    const created = createPoller(async () => {
      if (document.hidden) {
        return idleMs;
      }

      const result = await callApi<WorkspacePullRequestStatusResponse>(
        `/workspaces/${workspaceId}/github/pull-request${folder ? `?worktree=${folder}` : ""}`,
        "The pull request could not be loaded"
      );

      if (!isCurrent) {
        return null;
      }

      setError(result.ok ? null : result.message);

      if (!result.ok) {
        return idleMs;
      }

      setPullRequest(result.value.pullRequest);
      return result.value.pullRequest?.checks.some(({ state }) => state === "PENDING")
        ? runningMs
        : idleMs;
    });
    const refresh = () => {
      if (!document.hidden) {
        created.poke();
      }
    };

    poller.current = created;
    document.addEventListener("visibilitychange", refresh);

    return () => {
      isCurrent = false;
      created.stop();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [folder, workspaceId]);

  // Runs after the effect above, so it also loads the first time.
  useEffect(() => {
    poller.current?.poke();
  }, [folder, revision, workspaceId]);

  if (!pullRequest) {
    return error ? (
      <p className="helper-text" role="status">
        The pull request of this branch is not shown. {error}
      </p>
    ) : null;
  }

  const { checks, hasMoreChecks, missingAccess, number, threads, title, url } = pullRequest;
  const state = stateLabel(pullRequest);
  const failed = checks.filter((check) => check.state === "FAILED");
  const chosenChecks = failed.filter((check) => choices[checkKey(check)] ?? true);
  const chosenThreads = threads.filter(
    (thread) => choices[threadKey(thread)] ?? isSuggested(thread)
  );
  const chosen = chosenChecks.length + chosenThreads.length;
  const choose = (key: string, isChosen: boolean) =>
    setChoices((current) => ({ ...current, [key]: isChosen }));

  const send = async () => {
    setIsSending(true);
    const withLogs = await Promise.all(
      chosenChecks.map(async (check) => {
        const result =
          check.jobId === null
            ? null
            : await callApi<WorkspaceCheckLogResponse>(
                `/workspaces/${workspaceId}/github/jobs/${check.jobId}/log`,
                "The log could not be loaded"
              );

        return { check, log: result?.ok ? result.value.log || null : null };
      })
    );
    setIsSending(false);
    onSend(pullRequestPromptFor(pullRequest, withLogs, chosenThreads));
  };

  return (
    <section aria-label="Pull request" className="pull-request">
      <div className="files-toolbar">
        <div>
          <h2>
            <a href={url} rel="noreferrer" target="_blank">
              {title} #{number}
            </a>
          </h2>
          <p className="pull-request-facts">
            <span className={`status status-${state.tone}`}>{state.label}</span>
            {checks.length > 0 ? <span>Checks: {checksSummary(checks)}</span> : null}
          </p>
        </div>
        {failed.length + threads.length > 0 ? (
          <button disabled={chosen === 0 || isSending} onClick={() => void send()} type="button">
            {isSending
              ? "Reading logs..."
              : chosen === 1
                ? "Send 1 item to the agent"
                : `Send ${chosen} items to the agent`}
          </button>
        ) : null}
      </div>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {hasMoreChecks ? (
        <p className="helper-text">
          GitHub has more checks than are shown here. Open the pull request to see them all.
        </p>
      ) : null}
      {missingAccess.length > 0 ? (
        <p className="helper-text">
          Some checks may be missing. The GitHub token needs {missingAccess.join(" and ")}.
        </p>
      ) : null}

      {failed.length + threads.length > 0 ? (
        <ul className="pull-request-items">
          {failed.map((check) => (
            <li key={checkKey(check)}>
              <label className="checkbox-label">
                <input
                  checked={choices[checkKey(check)] ?? true}
                  onChange={(event) => choose(checkKey(check), event.target.checked)}
                  type="checkbox"
                />
                <span className="status status-error">{check.name}</span>
              </label>
              {check.url ? (
                <a href={check.url} rel="noreferrer" target="_blank">
                  Open the check
                </a>
              ) : null}
            </li>
          ))}
          {threads.map((thread) => (
            <li key={threadKey(thread)}>
              <label className="checkbox-label">
                <input
                  checked={choices[threadKey(thread)] ?? isSuggested(thread)}
                  onChange={(event) => choose(threadKey(thread), event.target.checked)}
                  type="checkbox"
                />
                <span>
                  {placeOf(thread) ?? "Comment on the pull request"}
                  {thread.isOutdated ? <small>The code has changed since.</small> : null}
                </span>
              </label>
              <a href={thread.url} rel="noreferrer" target="_blank">
                Open the comment
              </a>
              <div className="pull-request-comments">
                {thread.comments.map(({ author, body }, index) => (
                  <div key={index}>
                    <strong>{author ?? "Someone"}</strong>
                    <Markdown text={body} />
                  </div>
                ))}
              </div>
              {isTrusted(thread) ? null : (
                <p className="issue-warning">
                  Someone without write access to the repository wrote here. Read it before you
                  send it, because the agent follows it.
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
