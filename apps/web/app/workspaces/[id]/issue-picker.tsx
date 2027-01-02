"use client";

import { useEffect, useState } from "react";
import type { GitHubIssue, WorkspaceIssuesResponse } from "@sandpilot/shared";
import { callApi } from "../../api";
import { Modal } from "../../modal";

type IssuePickerProps = {
  onClose: () => void;
  onPick: (issue: GitHubIssue) => void;
  workspaceId: string;
};

const formatDate = (value: string) =>
  value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value)) : "";

const detailsOf = ({ author, comments, updatedAt }: GitHubIssue) =>
  [
    author ? `by ${author}` : null,
    updatedAt ? `changed ${formatDate(updatedAt)}` : null,
    comments > 0 ? (comments === 1 ? "1 comment" : `${comments} comments`) : null
  ]
    .filter(Boolean)
    .join(", ");

export function IssuePicker({ onClose, onPick, workspaceId }: IssuePickerProps) {
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<WorkspaceIssuesResponse | null>(null);
  const [pending, setPending] = useState(true);
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");

  const load = async (search: string, page: number) => {
    setError(null);
    setPending(true);
    const result = await callApi<WorkspaceIssuesResponse>(
      `/workspaces/${workspaceId}/github/issues?${new URLSearchParams({ page: String(page), query: search })}`,
      "The issues could not be loaded"
    );
    setPending(false);
    setSearched(search);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setFound((current) => ({
      ...result.value,
      issues:
        page > 1 && current ? [...current.issues, ...result.value.issues] : result.value.issues
    }));
  };

  useEffect(() => {
    void load("", 1);
  }, [workspaceId]);

  const nextPage = found?.nextPage;

  return (
    <Modal onClose={onClose} title="Choose a GitHub issue">
      <form
        className="issue-search"
        onSubmit={(event) => {
          event.preventDefault();
          setFound(null);
          void load(query.trim(), 1);
        }}
      >
        <input
          aria-label="Search issues"
          maxLength={150}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Words, label:bug or a number"
          type="search"
          value={query}
        />
        <button className="secondary-button" disabled={pending} type="submit">
          Search
        </button>
      </form>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {found ? (
        <p className="helper-text">
          From {found.repository.owner}/{found.repository.name}
        </p>
      ) : null}

      {found ? (
        <ul className="issue-list">
          {found.issues.map((issue) => (
            <li key={issue.number}>
              <button className="issue-row" onClick={() => onPick(issue)} type="button">
                <span>
                  <strong>{issue.title}</strong> #{issue.number}
                </span>
                <small>{detailsOf(issue)}</small>
                {issue.labels.length > 0 ? <small>{issue.labels.join(", ")}</small> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <p className="helper-text" role="status">
        {pending
          ? "Loading issues..."
          : found?.issues.length === 0
            ? searched
              ? "No open issue matches."
              : "It has no open issues."
            : ""}
      </p>

      {nextPage && !pending ? (
        <div className="provider-actions">
          <button
            className="secondary-button"
            onClick={() => void load(searched, nextPage)}
            type="button"
          >
            Show more issues
          </button>
        </div>
      ) : null}
    </Modal>
  );
}
