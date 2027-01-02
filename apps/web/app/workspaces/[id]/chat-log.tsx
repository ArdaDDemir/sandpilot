"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  changedLinesOf,
  chatBlocksFrom,
  isLongMessage,
  stepStateOf,
  stepVerbOf,
  type ChatItem,
  type ChatStep
} from "./chat-model";
import { Markdown } from "./markdown";

const stepsAtOnce = 6;
const endTolerance = 48;

const Diff = ({ text }: { text: string }) => (
  <div className="chat-step-diff">
    {text.split("\n").map((line, index) => (
      <code
        className={
          line.startsWith("+") ? "diff-added" : line.startsWith("-") ? "diff-removed" : undefined
        }
        key={index}
      >
        {line || " "}
      </code>
    ))}
  </div>
);

function Step({ isBusy, step }: { isBusy: boolean; step: ChatStep }) {
  const state = stepStateOf(step, isBusy);
  const changed = changedLinesOf(step);
  const [firstLine = "", ...otherLines] = step.subject.split("\n");
  const details = step.diff || step.output || otherLines.length > 0;
  const summary = (
    <>
      <span className="chat-step-verb">{stepVerbOf(step, state)}</span>{" "}
      <code>{firstLine || step.tool}</code>
      {changed ? (
        <small>
          {" "}
          <span className="chat-step-added">+{changed.added}</span>{" "}
          <span className="chat-step-removed">-{changed.removed}</span>
        </small>
      ) : null}
      {state === "failed" || state === "stopped" ? (
        <small className="chat-step-state">{state === "failed" ? "Failed" : "Stopped"}</small>
      ) : null}
    </>
  );

  return (
    <li className={`chat-step chat-step-${state}`}>
      {details ? (
        <details>
          <summary>{summary}</summary>
          {otherLines.length > 0 ? <pre>{step.subject}</pre> : null}
          {step.diff ? <Diff text={step.diff} /> : step.output ? <pre>{step.output}</pre> : null}
        </details>
      ) : (
        <p>{summary}</p>
      )}
    </li>
  );
}

function Steps({ isBusy, steps }: { isBusy: boolean; steps: ChatStep[] }) {
  const [showsAll, setShowsAll] = useState(false);
  const hidden = showsAll ? 0 : Math.max(0, steps.length - stepsAtOnce);

  return (
    <ol className="chat-steps">
      {hidden > 1 ? (
        <li className="chat-step chat-step-more">
          <button className="tiny-button" onClick={() => setShowsAll(true)} type="button">
            Show {hidden} earlier steps
          </button>
        </li>
      ) : null}
      {steps.slice(hidden > 1 ? hidden : 0).map((step) => (
        <Step isBusy={isBusy} key={step.id} step={step} />
      ))}
    </ol>
  );
}

function Prompt({ isSending = false, text }: { isSending?: boolean; text: string }) {
  const [showsAll, setShowsAll] = useState(false);
  const isLong = isLongMessage(text);

  return (
    <div className={`chat-prompt${isSending ? " chat-prompt-sending" : ""}`}>
      <p className={isLong && !showsAll ? "chat-prompt-short" : undefined}>{text}</p>
      {isLong ? (
        <button className="tiny-button" onClick={() => setShowsAll(!showsAll)} type="button">
          {showsAll ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}

type ChatLogProps = {
  /** What is shown after the last message. */
  children: ReactNode;
  /** True while the agent works or asks. */
  isBusy: boolean;
  items: ChatItem[];
  label: string;
  /** A prompt that the agent has not recorded yet. */
  sending: string | null;
  truncated: boolean;
};

export function ChatLog({ children, isBusy, items, label, sending, truncated }: ChatLogProps) {
  const blocks = useMemo(() => chatBlocksFrom(items), [items]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const followsEnd = useRef(true);
  const [isAtEnd, setIsAtEnd] = useState(true);

  const scrollToEnd = () => {
    const element = scrollRef.current;

    if (element) {
      element.scrollTop = element.scrollHeight;
    }
  };

  const notePosition = () => {
    const element = scrollRef.current;

    if (element) {
      followsEnd.current =
        element.scrollHeight - element.scrollTop - element.clientHeight < endTolerance;
      setIsAtEnd(followsEnd.current);
    }
  };

  useLayoutEffect(() => {
    // The answer to a new prompt appears at the end.
    if (sending) {
      followsEnd.current = true;
    }
  }, [sending]);

  useLayoutEffect(() => {
    if (followsEnd.current) {
      scrollToEnd();
    }
  }, [blocks, isBusy, sending]);

  // The question under the conversation takes some of its height.
  useEffect(() => {
    const element = scrollRef.current;

    if (!element) {
      return;
    }

    const observer = new ResizeObserver(() => {
      if (followsEnd.current) {
        scrollToEnd();
      }
    });
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  return (
    <div className="chat-frame">
      <div
        aria-label={label}
        className="chat-log"
        // Whoever opens a step or a long message wants to read it, and not to follow the end.
        onClick={() => requestAnimationFrame(notePosition)}
        onScroll={notePosition}
        ref={scrollRef}
        role="region"
        tabIndex={0}
      >
        {truncated ? (
          <p className="chat-notice">The beginning of this long conversation is not shown.</p>
        ) : null}
        {blocks.map((block) =>
          block.kind === "steps" ? (
            <Steps isBusy={isBusy} key={block.id} steps={block.steps} />
          ) : block.kind === "notice" ? (
            <p className="chat-notice" key={block.id}>
              {block.text}
            </p>
          ) : block.role === "user" ? (
            <Prompt key={block.id} text={block.text} />
          ) : (
            <Markdown key={block.id} text={block.text} />
          )
        )}
        {sending ? <Prompt isSending text={sending} /> : null}
        {children}
      </div>
      {isAtEnd ? null : (
        <button
          className="secondary-button chat-to-end"
          onClick={() => {
            followsEnd.current = true;
            scrollToEnd();
          }}
          type="button"
        >
          Go to the latest
        </button>
      )}
    </div>
  );
}
