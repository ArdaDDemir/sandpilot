"use client";

import { useEffect, useState } from "react";
import {
  agentNames,
  type AgentProvider,
  type AgentSessionCard,
  type AgentSessionResponse,
  type CodexWorkspaceDiagnosticsResponse,
  type DiagnosticCheck,
  type GitHubIssue,
  type ProviderCard,
  type WorkspaceGitBranchesResponse
} from "@sandpilot/shared";
import { callApi } from "../../api";
import { CallSign } from "../../icons";
import { accountOptions, firstReadyAgent, selectedAccount } from "./account-choice";
import { accountMissingMessage, AccountSelect } from "./account-select";
import { IssuePicker } from "./issue-picker";
import type { NewSessionForm } from "./new-session-form";
import { branchFor, folderOf, isLive, taskFrom, taskWithout } from "./session-model";
import type { AgentSessions } from "./use-agent-sessions";

const agentProviders: AgentProvider[] = ["CODEX", "CLAUDE", "OPENCODE"];

type NewSessionProps = {
  agents: AgentSessions;
  form: NewSessionForm;
  isVisible: boolean;
  onForm: (form: NewSessionForm) => void;
  onStarted: (session: AgentSessionCard, task: string) => void;
  onTask: (task: string) => void;
  /** Null until they are loaded. Nothing starts before, as the account is not known. */
  providers: ProviderCard[] | null;
  task: string;
  workspaceId: string;
};

export function NewSession({
  agents,
  form,
  isVisible,
  onForm,
  onStarted,
  onTask,
  providers,
  task,
  workspaceId
}: NewSessionProps) {
  const [branches, setBranches] = useState<WorkspaceGitBranchesResponse | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticCheck[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isPicking, setIsPicking] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!isVisible) {
      // An open dialog would block the page, even when it is not on the screen.
      setIsPicking(false);
      return;
    }

    const path = `/workspaces/${workspaceId}`;
    void callApi<WorkspaceGitBranchesResponse>(`${path}/git/branches`, "").then((result) =>
      setBranches(result.ok ? result.value : null)
    );
    void callApi<CodexWorkspaceDiagnosticsResponse>(
      `${path}/agent-sessions/codex/diagnostics`,
      ""
    ).then((result) => setDiagnostics(result.ok ? result.value.checks : []));
  }, [isVisible, workspaceId]);

  const { folders } = agents;
  const known = providers ?? [];
  const agent = form.agent ?? firstReadyAgent(agentProviders, known);
  const account = selectedAccount(known, agent, form.account);
  const isProjectBusy = (agents.sessions ?? []).some(
    (session) => isLive(session) && folderOf(session) === null
  );
  const place = !folders ? "project" : (form.place ?? (isProjectBusy || form.issue ? "branch" : "project"));
  const branch =
    form.branch ??
    branchFor(task, form.issue, [
      ...(branches?.branches ?? []),
      ...(folders?.worktrees.flatMap((item) => item.branch ?? []) ?? [])
    ]);
  // These checks describe Codex in the container. The account has a field of its own.
  const problems =
    agent === "CODEX"
      ? diagnostics.filter(({ id, status }) => status !== "OK" && id !== "codex-account")
      : [];

  const change = (changes: Partial<NewSessionForm>) => onForm({ ...form, ...changes });

  /** Puts an issue in the place of the chosen one, whose text must not stay without its warning. */
  const changeIssue = (issue: GitHubIssue | null) => {
    const rest = form.issue ? taskWithout(form.issue, task) : task.trim();

    if (
      rest === null &&
      !window.confirm("You changed the text of the issue. Delete the whole task?")
    ) {
      return;
    }

    change({ branch: null, issue });
    onTask([rest, issue ? taskFrom(issue) : null].filter(Boolean).join("\n\n"));
  };

  const start = async () => {
    if (!providers || pending) {
      return;
    }

    if (account === null && accountOptions(known, agent).length > 0) {
      setError(accountMissingMessage);
      return;
    }

    setError(null);
    setPending(true);
    const result = await callApi<AgentSessionResponse>(
      `/workspaces/${workspaceId}/agent-sessions`,
      `${agentNames[agent]} could not start`,
      {
        body: {
          // Without an account to send, the API explains what is missing.
          ...(account === null ? {} : { accountId: account || null }),
          branch: place === "branch" ? branch : null,
          issueNumber: form.issue?.number ?? null,
          prompt: task,
          provider: agent,
          title: form.issue?.title.slice(0, 200) ?? null
        }
      }
    );
    setPending(false);

    if (result.ok) {
      onStarted(result.value.agentSession, task.trim());
    } else {
      setError(result.message);
      void agents.refresh();
    }
  };

  return (
    <>
      <form
        className="new-session"
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <h2>New session</h2>

        <fieldset className="choice">
          <legend>Agent</legend>
          {agentProviders.map((item) => (
            <label key={item}>
              <input
                checked={agent === item}
                disabled={pending}
                name="agent"
                onChange={() => change({ account: null, agent: item })}
                type="radio"
              />
              <CallSign provider={item} />
              {agentNames[item]}
            </label>
          ))}
        </fieldset>

        <div className="new-session-field">
          <strong>Account</strong>
          {providers ? (
            <AccountSelect
              account={account}
              agent={agent}
              disabled={pending}
              onChange={(value) => change({ account: value })}
              providers={providers}
            />
          ) : (
            <p>Loading your accounts...</p>
          )}
        </div>

        {problems.length > 0 ? (
          <div className="agent-diagnostics" aria-label="Codex setup diagnostics">
            {problems.map((check) => (
              <div
                className={`agent-check agent-check-${check.status.toLowerCase()}`}
                key={check.id}
              >
                <strong>{check.label}</strong>
                <p>{check.message}</p>
                {check.fix ? <small>{check.fix}</small> : null}
              </div>
            ))}
          </div>
        ) : null}

        <div className="new-session-field">
          <label>
            Task
            <textarea
              disabled={pending}
              maxLength={20_000}
              onChange={(event) => onTask(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={`What should ${agentNames[agent]} do? You can also write this later.`}
              rows={Math.min(16, Math.max(4, task.split("\n").length + 1))}
              value={task}
            />
          </label>
          {form.issue ? (
            <p className="helper-text">
              From{" "}
              <a href={form.issue.url} rel="noreferrer" target="_blank">
                issue #{form.issue.number}
              </a>
              .{" "}
              <button
                className="tiny-button"
                disabled={pending}
                onClick={() => changeIssue(null)}
                type="button"
              >
                Remove
              </button>
            </p>
          ) : null}
          {form.issue && !form.issue.authorIsTrusted ? (
            <p className="issue-warning">
              {form.issue.author ?? "Someone"} wrote this issue and has no write access to the
              repository. Read the task before you start, because the agent follows it.
            </p>
          ) : null}
          {branches?.github ? (
            <div className="provider-actions">
              <button
                className="secondary-button"
                disabled={pending}
                onClick={() => setIsPicking(true)}
                type="button"
              >
                {form.issue ? "Choose another issue" : "Choose a GitHub issue"}
              </button>
            </div>
          ) : null}
        </div>

        {folders ? (
          <fieldset className="choice">
            <legend>Where it works</legend>
            <label>
              <input
                checked={place === "project"}
                disabled={pending || isProjectBusy}
                name="place"
                onChange={() => change({ place: "project" })}
                type="radio"
              />
              <span>
                Project folder
                <small>
                  {isProjectBusy
                    ? "An agent already works there"
                    : folders.current
                      ? `On ${folders.current}, as it is now`
                      : "As it is now"}
                </small>
              </span>
            </label>
            <label>
              <input
                checked={place === "branch"}
                disabled={pending}
                name="place"
                onChange={() => change({ place: "branch" })}
                type="radio"
              />
              <span>
                Its own branch
                <small>In a separate folder, next to other agents</small>
              </span>
            </label>
          </fieldset>
        ) : null}

        {place === "branch" ? (
          <div className="new-session-field">
            <label>
              Branch
              <input
                autoCapitalize="none"
                autoCorrect="off"
                disabled={pending}
                list="session-branches"
                maxLength={255}
                onChange={(event) => change({ branch: event.target.value })}
                placeholder="fix/timer"
                required
                spellCheck={false}
                value={branch}
              />
            </label>
            <datalist id="session-branches">
              {branches?.branches
                .filter((item) => item !== folders?.current)
                .map((item) => <option key={item} value={item} />)}
            </datalist>
            <p className="helper-text">
              A new branch starts at the last commit of the project folder. Changes that are not
              committed there, and installed packages, are not in the new folder.
            </p>
          </div>
        ) : null}

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="provider-actions">
          <button disabled={pending || !providers} type="submit">
            {pending ? "Starting..." : "Start session"}
          </button>
        </div>
      </form>

      {/* It has a form of its own, which must not be inside of this one. */}
      {isPicking ? (
        <IssuePicker
          onClose={() => setIsPicking(false)}
          onPick={(issue) => {
            changeIssue(issue);
            setIsPicking(false);
          }}
          workspaceId={workspaceId}
        />
      ) : null}
    </>
  );
}
