"use client";

import { useState } from "react";
import type { AgentInputResponse, AgentQuestion, AgentSessionCard } from "@sandpilot/shared";
import { callApi } from "../../api";

type AgentQuestionFormProps = {
  /** An answer in own words, which stays while something else is on the screen. */
  draft: string;
  onAnswered: () => void;
  onDraft: (draft: string) => void;
  onOpenTerminal: () => void;
  question: AgentQuestion;
  session: AgentSessionCard;
};

/** The question that an agent shows in its terminal. Its answers press the keys there. */
export function AgentQuestionForm({
  draft,
  onAnswered,
  onDraft,
  onOpenTerminal,
  question,
  session
}: AgentQuestionFormProps) {
  // The next question has another id, and can be answered at once.
  const [answered, setAnswered] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isSent = answered === question.id;
  const needsTerminal = question.needsTerminal || question.options.length === 0;

  const answer = async (option: number, ownAnswer?: string) => {
    if (isSent) {
      return;
    }

    setAnswered(question.id);
    setError(null);
    const result = await callApi<AgentInputResponse>(
      `/workspaces/${session.workspaceId}/agent-sessions/${session.id}/answer`,
      "The answer could not be sent",
      { body: { option, questionId: question.id, text: ownAnswer } }
    );

    if (!result.ok) {
      setAnswered(null);
      setError(result.message);
    } else if (ownAnswer) {
      onDraft("");
    }

    onAnswered();
  };

  // Buttons that are disabled would lose the focus, also when the same question goes on.
  return (
    <section aria-label="Question of the agent" className="agent-question" tabIndex={-1}>
      <p className="agent-question-text">{question.details}</p>
      {question.complete && !needsTerminal ? null : (
        <p className="helper-text">
          {needsTerminal
            ? "This one needs the terminal."
            : "Only the end of the question fits here."}{" "}
          <button className="tiny-button" onClick={onOpenTerminal} type="button">
            Open the terminal
          </button>
        </p>
      )}
      <ul className="agent-answers">
        {question.options.map((option, index) => (
          <li key={`${index}:${option.label}`}>
            {option.text ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();

                  if (draft.trim()) {
                    void answer(index, draft);
                  }
                }}
              >
                <input
                  aria-label={option.label}
                  maxLength={20_000}
                  onChange={(event) => onDraft(event.target.value)}
                  placeholder={option.label}
                  readOnly={isSent}
                  value={draft}
                />
                <button aria-disabled={isSent || !draft.trim()} type="submit">
                  Answer
                </button>
              </form>
            ) : (
              <button
                aria-disabled={isSent}
                aria-pressed={option.checked}
                className="secondary-button"
                onClick={() => void answer(index)}
                type="button"
              >
                <span>{option.label}</span>
                {option.description ? <small>{option.description}</small> : null}
              </button>
            )}
          </li>
        ))}
      </ul>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
