"use client";

import { useEffect, useRef, useState } from "react";
import {
  agentNames,
  type AgentInputResponse,
  type AgentSessionCard,
  type AgentSessionEventsResponse,
  type AgentSessionResponse,
  type ProviderCard
} from "@sandpilot/shared";
import { callApi } from "../../api";
import { CallSign, Icon } from "../../icons";
import { accountOptions, selectedAccount, workspaceSignIn } from "./account-choice";
import { accountMissingMessage, AccountSelect } from "./account-select";
import { terminalKeys } from "./agent-input";
import { AgentQuestionForm } from "./agent-question";
import { ChatLog } from "./chat-log";
import { isRecorded, isSending, userMessagesIn, type SentPrompt } from "./chat-model";
import { RemoveFolder } from "./remove-folder";
import { folderOf, isLive, nameOf, stateOf } from "./session-model";
import {
  SessionTerminal,
  type SessionTerminalHandle,
  type TerminalSize
} from "./session-terminal";
import type { AgentSessions } from "./use-agent-sessions";
import { useChat } from "./use-chat";
import { useSessionStream } from "./use-session-stream";

type View = "chat" | "terminal";

const viewKey = "sandpilot:agent-view";
const escapeKey = String.fromCharCode(27);
// An agent that stops writing for a second waits for the user.
const quietMs = 1_200;

const storedView = (): View => {
  try {
    return localStorage.getItem(viewKey) === "terminal" ? "terminal" : "chat";
  } catch {
    return "chat";
  }
};

const storeView = (view: View) => {
  try {
    localStorage.setItem(viewKey, view);
  } catch {
    // The choice then lasts until the page is closed.
  }
};

type SessionViewProps = {
  agents: AgentSessions;
  draft: string;
  isVisible: boolean;
  onDraft: (draft: string) => void;
  onReview: (folder: string | null) => void;
  onSent: (prompt: SentPrompt | null) => void;
  providers: ProviderCard[] | null;
  /** The last prompt, which the agent may not have recorded yet. */
  sent: SentPrompt | null;
  session: AgentSessionCard;
};

export function SessionView({
  agents,
  draft,
  isVisible,
  onDraft,
  onReview,
  onSent,
  providers,
  sent,
  session
}: SessionViewProps) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [view, setView] = useState(storedView);
  const [wantedAccount, setWantedAccount] = useState<string | null>(null);
  // The run whose output is in the terminal.
  const shownRun = useRef<string | null>(null);
  const size = useRef<TerminalSize | null>(null);
  const terminal = useRef<SessionTerminalHandle | null>(null);

  const isRunning = isLive(session);
  const agentName = agentNames[session.provider];
  const path = `/workspaces/${session.workspaceId}/agent-sessions/${session.id}`;
  const folder = folderOf(session);
  const folderExists = folder
    ? isRunning || agents.folders?.worktrees.some(({ name }) => name === folder)
    : Boolean(agents.folders);
  const branch =
    agents.folders?.worktrees.find(({ name }) => name === folder)?.branch ?? session.branchName;

  const { chat, read } = useChat(session, isVisible && view === "chat");
  const { isConnected, send } = useSessionStream(session, {
    onConnected: () => {
      if (size.current) {
        send({ ...size.current, type: "resize" });
      }
    },
    onEnded: () => {
      agents.put({
        ...session,
        activity: null,
        endedAt: new Date().toISOString(),
        status: "STOPPED"
      });
      read(0);
    },
    onOutput: (data) => {
      shownRun.current = session.startedAt;
      terminal.current?.write(data);
      read(quietMs);
    }
  });

  // The list is read less often than the conversation.
  useEffect(() => {
    if (chat.activity && chat.activity !== session.activity) {
      void agents.refresh();
    }
  }, [chat.activity]);

  // The output of a session that ended before this page opened was stored.
  useEffect(() => {
    if (isRunning || view !== "terminal" || shownRun.current === session.startedAt) {
      return;
    }

    let isCurrent = true;

    void callApi<AgentSessionEventsResponse>(
      `${path}/events`,
      "The terminal could not be loaded"
    ).then((result) => {
      if (!isCurrent) {
        return;
      }

      if (result.ok) {
        shownRun.current = session.startedAt;
        result.value.events.forEach((event) => terminal.current?.write(event.data));
      } else {
        setError(result.message);
      }
    });

    return () => {
      isCurrent = false;
    };
  }, [isRunning, path, session.startedAt, view]);

  // An agent can end before it takes the prompt, for example when its folder is not trusted.
  useEffect(() => {
    if (isRunning || !sent || !chat.isLoaded || chat.activity !== null) {
      return;
    }

    onSent(null);

    if (!isRecorded(sent, chat.items) && !draft) {
      onDraft(sent.text);
    }
  }, [chat, isRunning]);

  const openView = (next: View) => {
    setView(next);
    storeView(next);
  };

  const shownActivity = (view === "chat" ? chat.activity : null) ?? session.activity;
  const isPending =
    isRunning &&
    sent !== null &&
    isSending(sent, chat.items, shownActivity !== "WAITING", Date.now());
  // The agent needs a moment before it reacts to a prompt.
  const activity = !isRunning
    ? null
    : isPending && shownActivity === "WAITING"
      ? "WORKING"
      : shownActivity;
  const isBusy = activity === "WORKING" || activity === "ASKING";
  const state = stateOf({ ...session, activity });
  const question = view === "chat" && isRunning ? chat.question : null;

  const wanted =
    wantedAccount ??
    session.accountId ??
    (session.provider === "CLAUDE" ? workspaceSignIn : null);
  const known = providers ?? [];
  const account = selectedAccount(known, session.provider, wanted);
  const accounts = accountOptions(known, session.provider);

  const run = async <Value,>(action: string, fallback: string, body?: object) => {
    setError(null);
    setPending(true);
    const result = await callApi<Value>(`${path}/${action}`, fallback, { body, method: "POST" });
    setPending(false);

    if (!result.ok) {
      setError(result.message);
      return null;
    }

    return result.value;
  };

  const rememberSent = (text: string) => {
    onSent({ before: userMessagesIn(chat.items), sentAt: Date.now(), text });
    onDraft("");
  };

  const sendPrompt = async () => {
    const text = draft.trim();

    if (!text) {
      return;
    }

    if (await run<AgentInputResponse>("prompt", "The message could not be sent", { prompt: text })) {
      rememberSent(text);
      // The first message also names the session.
      void agents.refresh();
    }

    read(300);
  };

  const resume = async () => {
    if (account === null && accounts.length > 0) {
      setError(accountMissingMessage);
      return;
    }

    const text = draft.trim();
    const resumed = await run<AgentSessionResponse>("resume", `${agentName} could not start`, {
      ...(account === null ? {} : { accountId: account || null }),
      prompt: text || null
    });

    if (resumed) {
      if (text) {
        rememberSent(text);
      }

      agents.put(resumed.agentSession);
    }

    void agents.refreshFolders();
  };

  const stop = async () => {
    const stopped = await run<AgentSessionResponse>("stop", "The session could not be stopped");

    if (stopped) {
      agents.put(stopped.agentSession);
    }
  };

  const submit = () => (isRunning ? sendPrompt() : resume());

  return (
    <div className="session-view">
      <header className="agent-bar">
        <div className="agent-bar-title">
          <CallSign provider={session.provider} />
          <div>
            <h2>{nameOf(session)}</h2>
            <p role="status">
              <span className={`status status-${state.tone}`}>{state.label}</span>
              <span>
                {folder ? `on ${branch ?? folder}` : "in the project folder"}
                {session.issueNumber ? `, for issue #${session.issueNumber}` : ""}
              </span>
            </p>
          </div>
        </div>
        <div className="agent-bar-controls">
          <div aria-label="View" className="view-switch" role="group">
            {(["chat", "terminal"] as const).map((item) => (
              <button
                aria-pressed={view === item}
                key={item}
                onClick={() => openView(item)}
                type="button"
              >
                {item === "chat" ? "Chat" : "Terminal"}
              </button>
            ))}
          </div>
          {folderExists ? (
            <button
              className="secondary-button"
              onClick={() => onReview(folder)}
              type="button"
            >
              Review changes
            </button>
          ) : null}
          {isRunning ? (
            <button
              className="secondary-button"
              disabled={pending}
              onClick={() => void stop()}
              type="button"
            >
              Stop
            </button>
          ) : folder && folderExists ? (
            <RemoveFolder
              branch={branch}
              folder={folder}
              onRemoved={() => void agents.refreshFolders()}
              workspaceId={session.workspaceId}
            />
          ) : null}
        </div>
      </header>

      {view === "chat" ? (
        <ChatLog
          isBusy={isBusy}
          items={chat.items}
          label={`Conversation with ${agentName}`}
          sending={isPending ? sent.text : null}
          truncated={chat.truncated}
        >
          {chat.error ? (
            <p className="form-error" role="alert">
              {chat.error}
            </p>
          ) : chat.items.length > 0 || isPending ? null : (
            <div className="chat-hint">
              <h3>{chat.isLoaded ? "Nothing has been said yet" : "Loading the conversation"}</h3>
              {chat.isLoaded ? (
                <p>Write a task below. What the agent says and does then appears here.</p>
              ) : null}
            </div>
          )}
          {activity === "WORKING" ? (
            <p className="chat-working">
              <span aria-hidden="true" className="chat-working-mark" />
              {agentName} is working
              <button
                className="tiny-button"
                disabled={!isConnected}
                onClick={() => send({ data: escapeKey, type: "input" })}
                type="button"
              >
                Interrupt
              </button>
            </p>
          ) : null}
        </ChatLog>
      ) : null}

      <SessionTerminal
        isVisible={isVisible && view === "terminal"}
        key={session.startedAt}
        onInput={(data) => send({ data, type: "input" })}
        onSize={(next) => {
          size.current = next;
          send({ ...next, type: "resize" });
        }}
        ref={terminal}
      />

      {view === "terminal" && isRunning ? (
        <div aria-label="Terminal keys" className="terminal-keys" role="group">
          {terminalKeys.map((key) => (
            <button
              aria-label={key.name}
              className="tiny-button"
              disabled={!isConnected}
              key={key.label}
              onClick={() => send({ data: key.data, type: "input" })}
              type="button"
            >
              {key.label}
            </button>
          ))}
        </div>
      ) : null}

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {question ? (
        <AgentQuestionForm
          onAnswered={() => read(300)}
          onOpenTerminal={() => openView("terminal")}
          question={question}
          session={session}
        />
      ) : (
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <textarea
            aria-label={`Message to ${agentName}`}
            disabled={pending}
            maxLength={20_000}
            onChange={(event) => onDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                void submit();
              }
            }}
            placeholder={isRunning ? `Write to ${agentName}` : "Write what comes next, or only resume"}
            rows={Math.min(10, Math.max(2, draft.split("\n").length))}
            value={draft}
          />
          <div>
            {isRunning ? (
              <p className="key-hint">Ctrl or Cmd with Enter sends it.</p>
            ) : accounts.length > 1 || account === null ? (
              <AccountSelect
                account={account}
                agent={session.provider}
                disabled={pending}
                onChange={setWantedAccount}
                providers={known}
              />
            ) : (
              <p>The conversation goes on where it stopped.</p>
            )}
            {isRunning ? (
              <button disabled={pending || !draft.trim()} type="submit">
                <Icon name="send" />
                Send
              </button>
            ) : (
              <button disabled={pending || !providers} type="submit">
                {pending ? "Resuming..." : draft.trim() ? "Resume and send" : "Resume"}
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
