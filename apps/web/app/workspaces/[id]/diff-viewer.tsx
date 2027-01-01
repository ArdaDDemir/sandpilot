"use client";

import { Fragment, useMemo, useState } from "react";
import {
  diffRowsFrom,
  isCommentOn,
  parseDiff,
  type DiffComment,
  type DiffLine
} from "./diff-model";

type DiffViewerProps = {
  comments: DiffComment[];
  diff: string;
  /** The name of the file is already above the diff. */
  fileNamed: boolean;
  onChange: (comments: DiffComment[]) => void;
};

/** A lockfile can change thousands of lines, which are slow to show at once. */
const rowsAtOnce = 2_000;

const lineClass: Record<DiffLine["kind"], string> = {
  added: "diff-line diff-added",
  context: "diff-line",
  hunk: "diff-line diff-hunk",
  meta: "diff-line diff-meta",
  removed: "diff-line diff-removed"
};

export function DiffViewer({ comments, diff, fileNamed, onChange }: DiffViewerProps) {
  const rows = useMemo(
    () =>
      diffRowsFrom(parseDiff(diff)).filter(
        (row) => row.kind !== "file" || row.note || !fileNamed
      ),
    [diff, fileNamed]
  );
  const [limit, setLimit] = useState(rowsAtOnce);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [text, setText] = useState("");

  const close = () => {
    setOpenIndex(null);
    setText("");
  };

  const add = (line: DiffLine) => {
    if (line.line === null || !line.path || !text.trim()) {
      return;
    }

    onChange([
      ...comments,
      {
        id: `${Date.now()}-${comments.length}`,
        kind: line.kind,
        line: line.line,
        path: line.path,
        source: line.text.slice(1).trim(),
        text: text.trim()
      }
    ]);
    close();
  };

  return (
    <div aria-label="Unified diff" className="diff-viewer" role="region" tabIndex={0}>
      {rows.slice(0, limit).map((line, index) =>
        line.kind === "file" ? (
          <div className="diff-file" key={`${index}:${line.path}`}>
            <strong>{line.path}</strong>
            {line.note ? <span>{line.note}</span> : null}
          </div>
        ) : (
          <Fragment key={`${index}:${line.text}`}>
            <div className={lineClass[line.kind]}>
              {line.line !== null && line.path ? (
                <button
                  aria-expanded={openIndex === index}
                  aria-label={`Comment on ${line.kind === "removed" ? "removed line" : "line"} ${line.line} of ${line.path}`}
                  className="diff-line-number"
                  onClick={() => {
                    setText("");
                    setOpenIndex(openIndex === index ? null : index);
                  }}
                  type="button"
                >
                  {line.line}
                </button>
              ) : (
                <span className="diff-line-number" />
              )}
              <code>{line.text || " "}</code>
            </div>

            {line.line === null
              ? null
              : comments
                  .filter((comment) => isCommentOn(comment, line))
                  .map((comment) => (
                    <div className="diff-comment" key={comment.id}>
                      <p>{comment.text}</p>
                      <button
                        className="tiny-button"
                        onClick={() =>
                          onChange(comments.filter((item) => item.id !== comment.id))
                        }
                        type="button"
                      >
                        Remove
                      </button>
                    </div>
                  ))}

            {openIndex === index ? (
              <form
                className="diff-comment"
                onSubmit={(event) => {
                  event.preventDefault();
                  add(line);
                }}
              >
                <textarea
                  aria-label={`Comment for the agent on line ${line.line}`}
                  autoFocus
                  maxLength={2_000}
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      close();
                    }

                    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                      event.preventDefault();
                      add(line);
                    }
                  }}
                  placeholder="What should the agent change here?"
                  rows={2}
                  value={text}
                />
                <div className="provider-actions">
                  <button disabled={!text.trim()} type="submit">
                    Add comment
                  </button>
                  <button className="secondary-button" onClick={close} type="button">
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}
          </Fragment>
        )
      )}

      {rows.length > limit ? (
        <button
          className="secondary-button diff-more"
          onClick={() => setLimit(limit + rowsAtOnce)}
          type="button"
        >
          Show more lines ({(rows.length - limit).toLocaleString("en")} left)
        </button>
      ) : null}
    </div>
  );
}
