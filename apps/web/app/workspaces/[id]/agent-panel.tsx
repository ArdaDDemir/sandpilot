"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentSessionCard, ProviderCard, ProvidersResponse } from "@sandpilot/shared";
import { callApi } from "../../api";
import { CallSign, Icon } from "../../icons";
import { NotificationControl } from "../../notification-control";
import type { SentPrompt } from "./chat-model";
import { NewSession } from "./new-session";
import { emptySessionForm, newSessionDraft, type NewSessionForm } from "./new-session-form";
import { isLive, nameOf, stateOf } from "./session-model";
import { SessionView } from "./session-view";
import type { AgentSessions } from "./use-agent-sessions";

const sessionsAtOnce = 8;
// The lists are above and below the conversation there, as in the style sheet.
const smallScreen = "(max-width: 48rem)";

const formatTime = ({ createdAt, startedAt }: AgentSessionCard) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(startedAt ?? createdAt)
  );

type SessionListProps = {
  className?: string;
  onSelect: (sessionId: string) => void;
  selectedId: string | null | undefined;
  sessions: AgentSessionCard[];
  title: string;
};

function SessionList({
  className,
  onSelect,
  selectedId,
  sessions,
  title
}: SessionListProps) {
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? sessions : sessions.slice(0, sessionsAtOnce);

  return sessions.length > 0 ? (
    <section aria-label={title} className={className}>
      <h3>{title}</h3>
      <div className="agent-session-list">
        {shown.map((session) => {
          const state = stateOf(session);

          return (
            <button
              aria-current={selectedId === session.id ? "true" : undefined}
              className={`agent-session-row ${selectedId === session.id ? "active" : ""}`}
              key={session.id}
              onClick={() => onSelect(session.id)}
              type="button"
            >
              <CallSign provider={session.provider} />
              <span>
                <strong>{nameOf(session)}</strong>
                {isLive(session) ? (
                  <span className={`status status-${state.tone}`}>{state.label}</span>
                ) : null}
                <small className="agent-session-place">
                  {session.branchName ?? "Project folder"}
                </small>
                {isLive(session) ? null : <small>{formatTime(session)}</small>}
              </span>
            </button>
          );
        })}
      </div>
      {shown.length < sessions.length ? (
        <button className="tiny-button" onClick={() => setShowsAll(true)} type="button">
          Show all {sessions.length}
        </button>
      ) : null}
    </section>
  ) : null;
}

type AgentPanelProps = {
  agents: AgentSessions;
  drafts: Record<string, string>;
  form: NewSessionForm;
  isVisible: boolean;
  /** The session that the address named when the page opened. */
  linkedId: string | null;
  onDraft: (key: string, draft: string) => void;
  onForm: (form: NewSessionForm) => void;
  onReview: (folder: string | null) => void;
  onSelect: (sessionId: string | null) => void;
  /** Null for a new session, and undefined until the sessions are loaded. */
  selectedId: string | null | undefined;
  workspaceId: string;
};

export function AgentPanel({
  agents,
  drafts,
  form,
  isVisible,
  linkedId,
  onDraft,
  onForm,
  onReview,
  onSelect,
  selectedId,
  workspaceId
}: AgentPanelProps) {
  const main = useRef<HTMLDivElement | null>(null);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderCard[] | null>(null);
  const [sent, setSent] = useState<Record<string, SentPrompt | null>>({});
  const sessions = agents.sessions ?? [];
  const selected = sessions.find(({ id }) => id === selectedId);

  // Accounts can change on another page while this one stays open.
  useEffect(() => {
    if (isVisible) {
      void callApi<ProvidersResponse>("/providers", "Your accounts could not be loaded").then(
        (result) => {
          setAccountsError(result.ok ? null : result.message);

          if (result.ok) {
            setProviders(result.value.providers);
          }
        }
      );
    }
  }, [isVisible]);

  const showMain = () => {
    if (window.matchMedia(smallScreen).matches) {
      main.current?.scrollIntoView();
    }
  };

  const choose = (sessionId: string | null) => {
    onSelect(sessionId);
    showMain();
  };

  // A notification leads to the conversation, and not to the list above it.
  useEffect(() => {
    if (linkedId && selected?.id === linkedId) {
      showMain();
    }
  }, [linkedId, selected?.id]);

  const remember = (id: string, prompt: SentPrompt | null) =>
    setSent((current) => ({ ...current, [id]: prompt }));

  const error = accountsError ?? agents.error;

  return (
    <section className="agent-session-layout" aria-label="Agents">
      <aside className="agent-session-sidebar" aria-label="Sessions">
        <button
          aria-current={selectedId === null ? "true" : undefined}
          className={selectedId === null ? undefined : "secondary-button"}
          onClick={() => choose(null)}
          type="button"
        >
          <Icon name="plus" />
          New session
        </button>
        <SessionList
          onSelect={choose}
          selectedId={selectedId}
          sessions={sessions.filter(isLive)}
          title="Running"
        />
        <SessionList
          className="earlier-sessions"
          onSelect={choose}
          selectedId={selectedId}
          sessions={sessions.filter((session) => !isLive(session))}
          title="Earlier"
        />
        <NotificationControl />
      </aside>

      <div className="agent-session-main" ref={main}>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {selected ? (
          <SessionView
            agents={agents}
            draft={drafts[selected.id] ?? ""}
            isVisible={isVisible}
            key={selected.id}
            onDraft={(draft) => onDraft(selected.id, draft)}
            onReview={onReview}
            onSent={(prompt) => remember(selected.id, prompt)}
            providers={providers}
            sent={sent[selected.id] ?? null}
            session={selected}
          />
        ) : selectedId === null ? (
          <NewSession
            agents={agents}
            form={form}
            isVisible={isVisible}
            onForm={onForm}
            onStarted={(session, task) => {
              if (task) {
                remember(session.id, { before: 0, sentAt: Date.now(), text: task });
              }

              onDraft(newSessionDraft, "");
              onForm(emptySessionForm);
              agents.put(session);
              void agents.refreshFolders();
              choose(session.id);
            }}
            onTask={(task) => onDraft(newSessionDraft, task)}
            providers={providers}
            task={drafts[newSessionDraft] ?? ""}
            workspaceId={workspaceId}
          />
        ) : error ? null : (
          <p role="status">Loading sessions...</p>
        )}
      </div>
    </section>
  );
}
