"use client";

import { useEffect, useState, type ReactNode } from "react";
import type {
  AgentSessionCard,
  WorkspaceGitBranchesResponse,
  WorkspaceGitSwitchResponse,
  WorkspacePullRequestResponse,
  WorkspaceWorktreesResponse
} from "@sandpilot/shared";
import { apiUrl, errorMessageFrom } from "../../api";

type BranchFormsProps = {
  /** The commit form, which comes between creating a branch and opening a pull request. */
  children: ReactNode;
  defaultBranch: string | null;
  disabled: boolean;
  /** The folder of an agent, or null for the project folder. */
  folder: string | null;
  folders: WorkspaceWorktreesResponse | null;
  /** Called after the working tree or the branch may have changed. */
  onChanged: () => void;
  onError: (message: string | null) => void;
  /** Changes when other Git commands ran. */
  revision: number;
  /** The session that works in the folder. Its task describes the pull request. */
  session: AgentSessionCard | null;
  workspaceId: string;
};

export function BranchForms({
  children,
  defaultBranch,
  disabled,
  folder,
  folders,
  onChanged,
  onError,
  revision,
  session,
  workspaceId
}: BranchFormsProps) {
  const [base, setBase] = useState(defaultBranch ?? "main");
  const [ownBody, setBody] = useState<string | null>(null);
  const [draft, setDraft] = useState(false);
  const [newBranch, setNewBranch] = useState("");
  const [pending, setPending] = useState<"pull-request" | "switch" | null>(null);
  const [pullRequest, setPullRequest] = useState<WorkspacePullRequestResponse | null>(null);
  const [state, setState] = useState<WorkspaceGitBranchesResponse | null>(null);
  const [ownTitle, setTitle] = useState<string | null>(null);
  const body = ownBody ?? (session?.issueNumber ? `Closes #${session.issueNumber}` : "");
  const title = ownTitle ?? session?.title ?? "";

  const load = async () => {
    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/git/branches${folder ? `?worktree=${folder}` : ""}`,
        {
          credentials: "include"
        }
      );

      // A folder without a repository has no branches, and the status already says so.
      setState(response.ok ? ((await response.json()) as WorkspaceGitBranchesResponse) : null);
    } catch {
      setState(null);
    }
  };

  useEffect(() => {
    void load();
  }, [revision, workspaceId]);

  const post = async <Result,>(
    action: "pull-request" | "switch",
    payload: object,
    fallback: string
  ) => {
    onError(null);
    setPending(action);

    try {
      const response = await fetch(`${apiUrl}/workspaces/${workspaceId}/git/${action}`, {
        body: JSON.stringify({ ...payload, worktree: folder }),
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        method: "POST"
      });
      const result: unknown = await response.json();

      if (!response.ok) {
        onError(errorMessageFrom(result, fallback));
        return null;
      }

      return result as Result;
    } catch {
      onError(fallback);
      return null;
    } finally {
      setPending(null);
    }
  };

  const switchTo = async (branch: string, create: boolean) => {
    const result = await post<WorkspaceGitSwitchResponse>(
      "switch",
      { branch, create },
      "The branch could not be changed"
    );

    if (result) {
      setNewBranch("");
      setPullRequest(null);
      await load();
      onChanged();
    }
  };

  if (!state) {
    return children;
  }

  // Git refuses to check out a branch in two folders.
  const branchesElsewhere = [
    folder ? folders?.current : null,
    ...(folders?.worktrees.flatMap(({ branch, name }) => (name === folder ? [] : branch)) ?? [])
  ];
  const isDisabled = disabled || pending !== null;
  const { current, github } = state;
  const branches =
    current && !state.branches.includes(current)
      ? [current, ...state.branches]
      : state.branches;

  return (
    <>
      <form
        className="git-command-form"
        onSubmit={(event) => {
          event.preventDefault();
          void switchTo(newBranch, true);
        }}
      >
        <label>
          Current branch
          <select
            disabled={isDisabled}
            onChange={(event) => void switchTo(event.target.value, false)}
            value={current ?? ""}
          >
            {current ? null : <option value="">No branch checked out</option>}
            {branches.map((branch) => (
              <option
                disabled={branch !== current && branchesElsewhere.includes(branch)}
                key={branch}
                value={branch}
              >
                {branch !== current && branchesElsewhere.includes(branch)
                  ? `${branch} (open in another folder)`
                  : branch}
              </option>
            ))}
          </select>
        </label>
        <label>
          New branch
          <input
            autoCapitalize="none"
            autoCorrect="off"
            maxLength={255}
            onChange={(event) => setNewBranch(event.target.value)}
            placeholder="feat/login"
            required
            spellCheck={false}
            value={newBranch}
          />
        </label>
        <button
          className="secondary-button"
          disabled={!newBranch.trim() || isDisabled}
          type="submit"
        >
          Create branch
        </button>
        <p className="helper-text">Uncommitted changes move to the new branch.</p>
      </form>

      {children}

      {github ? (
        <form
          className="git-command-form"
          onSubmit={(event) => {
            event.preventDefault();
            void post<WorkspacePullRequestResponse>(
              "pull-request",
              { base, body, draft, title },
              "The pull request could not be opened"
            ).then((opened) => {
              setPullRequest(opened);

              if (opened) {
                onChanged();
              }
            });
          }}
        >
          <h3>Pull request</h3>
          {current && current !== base ? (
            <>
              <p className="helper-text">
                Pushes {current} to {github.owner}/{github.name}. Changes that are not
                committed stay here.
              </p>
              <label>
                Title
                <input
                  maxLength={250}
                  onChange={(event) => setTitle(event.target.value)}
                  required
                  value={title}
                />
              </label>
              <label>
                Description
                <textarea
                  maxLength={20_000}
                  onChange={(event) => setBody(event.target.value)}
                  rows={3}
                  value={body}
                />
              </label>
              <label>
                Target branch
                <input
                  autoCapitalize="none"
                  maxLength={255}
                  onChange={(event) => setBase(event.target.value)}
                  required
                  spellCheck={false}
                  value={base}
                />
              </label>
              <label className="checkbox-label">
                <input
                  checked={draft}
                  onChange={(event) => setDraft(event.target.checked)}
                  type="checkbox"
                />
                Open as a draft
              </label>
              <button
                className="secondary-button"
                disabled={!title.trim() || isDisabled}
                type="submit"
              >
                {pending === "pull-request" ? "Opening..." : "Push and open pull request"}
              </button>
            </>
          ) : (
            <p className="helper-text">
              Create a branch for your changes, then open a pull request from it.
            </p>
          )}
          {pullRequest ? (
            <p role="status">
              <a href={pullRequest.url} rel="noreferrer" target="_blank">
                Pull request #{pullRequest.number}
              </a>{" "}
              {pullRequest.existing ? "was already open and is updated." : "is open."}
            </p>
          ) : null}
        </form>
      ) : null}
    </>
  );
}
