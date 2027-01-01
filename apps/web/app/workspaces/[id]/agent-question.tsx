"use client";

import { useState } from "react";
import type { AgentInputResponse, AgentQuestion, AgentSessionCard } from "@sandpilot/shared";
import { callApi } from "../../api";

type AgentQuestionFormProps = {
  onAnswered: () => void;
  onOpenTerminal: () => void;
  question: AgentQuestion;
  session: AgentSessionCard;
};

/** The question that an agent shows in its terminal. Its answers press the keys there. */
export function AgentQuestionForm({
  onAnswered,
  onOpenTerminal,
  question,
  session
}: AgentQuestionFormProps) {
  // The next question has another id, and can be answered at once.
  const [answered, setAnswered] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const isSent = answered === question.id;

  const answer = async (option: number, ownAnswer?: string) => {
    setAnswered(question.id);
    setError(null);
    const result = await callApi<AgentInputResponse>(
      `/workspaces/${session.workspaceId}/agent-sessions/${session.id}/answer`,
      "The answer could not be sent",
      { body: { option, questionId: question.id, text: ownAnswer } }
    );

    if (result.ok) {
      setText("");
    } else {
      setAnswered(null);
      setError(result.message);
    }

    onAnswered();
  };

  return (
    <section aria-label="Question of the agent" className="agent-question">
      <p className="agent-question-text">{question.details}</p>
      {question.complete && question.options.length > 0 ? null : (
        <p className="helper-text">
          {question.complete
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
                  void answer(index, text);
                }}
              >
                <input
                  aria-label={option.label}
                  disabled={isSent}
                  maxLength={20_000}
                  onChange={(event) => setText(event.target.value)}
                  placeholder={option.label}
                  value={text}
                />
                <button disabled={isSent || !text.trim()} type="submit">
                  Answer
                </button>
              </form>
            ) : (
              <button
                aria-pressed={option.checked}
                className="secondary-button"
                disabled={isSent}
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
