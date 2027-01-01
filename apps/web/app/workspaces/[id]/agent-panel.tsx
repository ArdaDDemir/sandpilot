"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import {
  agentNames,
  agentSessionNotRunningMessage,
  type AgentProvider,
  type AgentSessionCard,
  type AgentSessionEventsResponse,
  type AgentSessionResponse,
  type AgentSessionsResponse,
  type AgentSessionServerMessage,
  type CodexWorkspaceDiagnosticsResponse,
  type DiagnosticCheck,
  type ProviderCard,
  type ProvidersResponse
} from "@sandpilot/shared";
import { apiSocketUrl, apiUrl, errorMessageFrom } from "../../api";
import { CallSign, Icon } from "../../icons";
import { NotificationControl } from "../../notification-control";
import { terminalOptions } from "../../terminal-theme";
import {
  accountLabelOf,
  accountOptions,
  firstReadyAgent,
  selectedAccount,
  workspaceSignIn
} from "./account-choice";
import { promptInputFor, terminalKeys } from "./agent-input";

type AgentPanelProps = {
  onPromptChange: (prompt: string) => void;
  prompt: string;
  workspaceId: string;
};

const agentProviders: AgentProvider[] = ["CODEX", "CLAUDE", "OPENCODE"];
/** Not an account id, and not the empty value of the sign-in inside a workspace. */
const unchosen = "unchosen";
const noProviders: ProviderCard[] = [];

const agentStreamUrlFor = (workspaceId: string, sessionId: string) =>
  apiSocketUrl(
    `/workspaces/${encodeURIComponent(workspaceId)}/agent-sessions/${encodeURIComponent(
      sessionId
    )}/stream`
  );

const formatSessionTime = (session: AgentSessionCard) => {
  const value = session.startedAt ?? session.createdAt;

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
};

const statusLabelFor = (session: AgentSessionCard) =>
  session.status === "RUNNING"
    ? "Running"
    : session.status === "STARTING"
      ? "Starting"
      : session.status === "ERROR"
        ? "Error"
        : "Closed";

// Agents that read a prompt and Enter at once can take both for pasted text.
const submitDelayMs = 150;

export function AgentPanel({ onPromptChange, prompt, workspaceId }: AgentPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fitTerminalRef = useRef<() => void>(() => undefined);
  const socketRef = useRef<WebSocket | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  // Null until someone chooses, or opens a session.
  const [chosenAgent, setChosenAgent] = useState<AgentProvider | null>(null);
  const [wantedAccount, setWantedAccount] = useState<string | null>(null);
  // Null until they are loaded. Nothing starts before, as the account is not known.
  const [loadedProviders, setProviders] = useState<ProviderCard[] | null>(null);
  const providers = loadedProviders ?? noProviders;
  const [accountsFailed, setAccountsFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticCheck[]>([]);
  const [sessions, setSessions] = useState<AgentSessionCard[]>([]);
  const [session, setSession] = useState<AgentSessionCard | null>(null);
  const [socketReady, setSocketReady] = useState(false);
  const [status, setStatus] = useState("No session selected");

  const agent = chosenAgent ?? firstReadyAgent(agentProviders, providers);
  const options = accountOptions(providers, agent);
  const account = selectedAccount(providers, agent, wantedAccount);

  const loadSessionEvents = async (nextSession: AgentSessionCard) => {
    terminalRef.current?.clear();

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/agent-sessions/${nextSession.id}/events`,
        {
          credentials: "include"
        }
      );

      if (!response.ok) {
        return;
      }

      const body = (await response.json()) as AgentSessionEventsResponse;

      for (const event of body.events) {
        terminalRef.current?.write(event.data);
      }
    } catch {
      // The session can still be resumed even if transcript replay fails.
    }
  };

  const connectStream = (nextSession: AgentSessionCard) => {
    socketRef.current?.close();
    setSocketReady(false);
    const socket = new WebSocket(agentStreamUrlFor(workspaceId, nextSession.id));
    socketRef.current = socket;

    socket.addEventListener("open", () => {
      setSocketReady(true);
      setStatus("Connected");
      fitTerminalRef.current();
      socket.send(
        JSON.stringify({
          type: "resize",
          cols: terminalRef.current?.cols ?? 100,
          rows: terminalRef.current?.rows ?? 24
        })
      );
      terminalRef.current?.focus();
    });

    socket.addEventListener("message", (message) => {
      const parsed = JSON.parse(message.data as string) as AgentSessionServerMessage;

      if (parsed.type === "connected") {
        setStatus(`${agentNames[nextSession.provider]} ready`);
        // Sizes sent before the runner connection opens are dropped.
        fitTerminalRef.current();
        return;
      }

      if (parsed.type === "output") {
        terminalRef.current?.write(parsed.data);
        return;
      }

      if (parsed.type === "error") {
        setError(parsed.message);
        setStatus("Disconnected");
        terminalRef.current?.writeln(`\r\n${parsed.message}`);
        if (parsed.message === agentSessionNotRunningMessage) {
          setSession((current) =>
            current
              ? {
                  ...current,
                  endedAt: new Date().toISOString(),
                  status: "STOPPED"
                }
              : current
          );
        }
        return;
      }

      setStatus("Disconnected");
      setSession((current) =>
        current
          ? {
              ...current,
              endedAt: new Date().toISOString(),
              status: "STOPPED"
            }
          : current
      );
      setSessions((current) =>
        current.map((item) =>
          item.id === nextSession.id
            ? {
                ...item,
                endedAt: new Date().toISOString(),
                status: "STOPPED"
              }
            : item
        )
      );
      terminalRef.current?.writeln(`\r\n${parsed.message}`);
    });

    socket.addEventListener("close", () => {
      setSocketReady(false);
      setStatus("Disconnected");
    });

    socket.addEventListener("error", () => {
      setSocketReady(false);
      setStatus("Disconnected");
      setError("Agent stream disconnected");
    });
  };

  const selectSession = async (nextSession: AgentSessionCard) => {
    setError(null);
    setSession(nextSession);
    setChosenAgent(nextSession.provider);
    setWantedAccount(
      nextSession.accountId ?? (nextSession.provider === "CLAUDE" ? workspaceSignIn : null)
    );
    setStatus(nextSession.status.toLowerCase());
    socketRef.current?.close();
    setSocketReady(false);

    if (nextSession.status === "RUNNING" || nextSession.status === "STARTING") {
      terminalRef.current?.clear();
      connectStream(nextSession);
      return;
    }

    await loadSessionEvents(nextSession);
  };

  const refreshSessions = async (selectSessionId?: string) => {
    try {
      const response = await fetch(`${apiUrl}/workspaces/${workspaceId}/agent-sessions`, {
        credentials: "include"
      });

      if (!response.ok) {
        return;
      }

      const body = (await response.json()) as AgentSessionsResponse;
      setSessions(body.agentSessions);

      const nextSession =
        body.agentSessions.find((item) => item.id === selectSessionId) ??
        body.agentSessions[0] ??
        null;

      if (nextSession && (!session || selectSessionId)) {
        await selectSession(nextSession);
      }
    } catch {
      // The diagnostics area will still show setup issues when available.
    }
  };

  useEffect(() => {
    let disposed = false;
    let fitFrame: number | null = null;
    let fitTimers: number[] = [];
    let resizeObserver: ResizeObserver | null = null;

    const startTerminal = async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit")
      ]);

      if (disposed || !containerRef.current) {
        return undefined;
      }

      const terminal = new Terminal({ ...terminalOptions, cols: 100 });
      const fitAddon = new FitAddon();

      terminal.loadAddon(fitAddon);
      terminal.open(containerRef.current);
      terminalRef.current = terminal;

      const fitTerminal = () => {
        const bounds = containerRef.current?.getBoundingClientRect();

        if (!bounds || bounds.width < 120 || bounds.height < 120) {
          return;
        }

        fitAddon.fit();

        if (terminal.cols > 10 && socketRef.current?.readyState === WebSocket.OPEN) {
          socketRef.current.send(
            JSON.stringify({
              type: "resize",
              cols: terminal.cols,
              rows: terminal.rows
            })
          );
        }
      };
      const clearScheduledFits = () => {
        if (fitFrame !== null) {
          cancelAnimationFrame(fitFrame);
          fitFrame = null;
        }

        for (const timer of fitTimers) {
          window.clearTimeout(timer);
        }

        fitTimers = [];
      };
      const scheduleFit = () => {
        clearScheduledFits();

        fitFrame = requestAnimationFrame(() => {
          fitTerminal();
          requestAnimationFrame(fitTerminal);
        });

        fitTimers = [50, 150, 350, 800].map((delay) =>
          window.setTimeout(fitTerminal, delay)
        );
      };
      fitTerminalRef.current = scheduleFit;

      const dataDisposable = terminal.onData((data) => {
        if (socketRef.current?.readyState === WebSocket.OPEN) {
          socketRef.current.send(
            JSON.stringify({
              type: "input",
              data
            })
          );
        }
      });

      resizeObserver = new ResizeObserver(() => {
        scheduleFit();
      });
      resizeObserver.observe(containerRef.current);
      scheduleFit();

      return () => {
        clearScheduledFits();
        fitTerminalRef.current = () => undefined;
        dataDisposable.dispose();
        terminal.dispose();
      };
    };

    const loadDiagnostics = async () => {
      try {
        const response = await fetch(
          `${apiUrl}/workspaces/${workspaceId}/agent-sessions/codex/diagnostics`,
          {
            credentials: "include"
          }
        );

        if (!response.ok) {
          return;
        }

        const body = (await response.json()) as CodexWorkspaceDiagnosticsResponse;
        setDiagnostics(body.checks);
      } catch {
        setDiagnostics([]);
      }
    };

    const loadAccounts = async () => {
      try {
        const response = await fetch(`${apiUrl}/providers`, { credentials: "include" });

        if (!response.ok) {
          throw new Error(`Status ${response.status}`);
        }

        setProviders(((await response.json()) as ProvidersResponse).providers);
      } catch {
        setAccountsFailed(true);
      }
    };

    let terminalCleanup: (() => void) | undefined;
    void startTerminal().then((cleanup) => {
      terminalCleanup = cleanup;
      void refreshSessions();
    });
    void loadDiagnostics();
    void loadAccounts();

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      terminalCleanup?.();
      terminalRef.current = null;
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [workspaceId]);

  const upsertSession = (nextSession: AgentSessionCard) => {
    setSessions((current) => {
      const withoutSession = current.filter((item) => item.id !== nextSession.id);
      return [nextSession, ...withoutSession];
    });
    setSession(nextSession);
  };

  /** Posts to the sessions of this workspace. Shows the error and returns null on failure. */
  const postSession = async (path: string, fallback: string, body?: object) => {
    setError(null);
    setPending(true);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/agent-sessions${path}`,
        {
          body: body ? JSON.stringify(body) : undefined,
          credentials: "include",
          headers: body ? { "Content-Type": "application/json" } : undefined,
          method: "POST"
        }
      );
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setError(errorMessageFrom(payload, fallback));
        return null;
      }

      const { agentSession } = payload as AgentSessionResponse;
      upsertSession(agentSession);
      setStatus(agentSession.status.toLowerCase());
      return agentSession;
    } catch {
      setError(`${fallback}. The API did not respond.`);
      return null;
    } finally {
      setPending(false);
    }
  };

  // Without an account to send, the API explains what is missing.
  const accountChoice = account === null ? {} : { accountId: account || null };

  const accountMissing = () => {
    if (account !== null || options.length === 0) {
      return false;
    }

    setError(
      "Choose an account first. One that is not connected needs a new sign-in or key under Accounts."
    );
    return true;
  };

  const startAgent = async () => {
    if (accountMissing()) {
      return;
    }

    terminalRef.current?.clear();
    const started = await postSession("", `Failed to start ${agentNames[agent]}`, {
      ...accountChoice,
      provider: agent
    });

    if (started) {
      connectStream(started);
    } else {
      setStatus("Setup required");
    }
  };

  const resumeAgent = async () => {
    if (!session || accountMissing()) {
      return;
    }

    const resumed = await postSession(
      `/${session.id}/resume`,
      `Failed to resume ${agentNames[session.provider]}`,
      accountChoice
    );

    if (resumed) {
      connectStream(resumed);
    }
  };

  const stopAgent = async () => {
    if (!session) {
      return;
    }

    const stopped = await postSession(`/${session.id}/stop`, "Failed to stop the session");

    if (stopped) {
      socketRef.current?.close();
      terminalRef.current?.writeln(`\r\n${agentNames[stopped.provider]} session stopped.`);
    }
  };

  const sendKeys = (data: string) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type: "input", data }));
    }
  };

  const sendPrompt = () => {
    const socket = socketRef.current;

    if (!prompt.trim() || socket?.readyState !== WebSocket.OPEN) {
      return;
    }

    sendKeys(
      promptInputFor(
        prompt.trim(),
        terminalRef.current?.modes.bracketedPasteMode ?? false
      )
    );
    window.setTimeout(() => {
      // The user may have opened another session in the meantime.
      if (socketRef.current === socket) {
        sendKeys("\r");
      }
    }, submitDelayMs);
    onPromptChange("");
  };

  const canResume =
    session?.status === "STOPPED" &&
    session.provider === agent &&
    Boolean(session.providerSessionId);

  const isActive = session?.status === "RUNNING" || session?.status === "STARTING";
  const activeName = agentNames[isActive && session ? session.provider : agent];
  // These checks describe the Codex login and CLI.
  const problems =
    agent === "CODEX" ? diagnostics.filter((check) => check.status !== "OK") : [];

  return (
    <section className="terminal-panel" aria-label="Agent session">
      <div className="agent-session-layout">
        <aside className="agent-session-sidebar" aria-label="Session history">
          <h2>Sessions</h2>

          <div className="agent-session-list">
            {sessions.length > 0 ? (
              sessions.map((item) => (
                <button
                  className={`agent-session-row ${
                    session?.id === item.id ? "active" : ""
                  }`}
                  key={item.id}
                  onClick={() => void selectSession(item)}
                  type="button"
                >
                  <CallSign provider={item.provider} />
                  <span>
                    <strong>{formatSessionTime(item)}</strong>
                    <small>
                      {accountLabelOf(providers, item.provider, item.accountId) ??
                        agentNames[item.provider]}
                      , {statusLabelFor(item).toLowerCase()}
                    </small>
                  </span>
                </button>
              ))
            ) : (
              <p className="agent-session-empty">Sessions you start appear here.</p>
            )}
          </div>

          <NotificationControl />
        </aside>

        <div className="agent-session-main">
          <div className="agent-bar">
            <div className="agent-bar-title">
              <CallSign provider={isActive && session ? session.provider : agent} />
              <div>
                <h2>{activeName}</h2>
                <p role="status">{status}</p>
              </div>
            </div>
            <div className="agent-bar-controls">
              <select
                aria-label="Agent"
                disabled={pending || isActive}
                onChange={(event) => {
                  setChosenAgent(event.target.value as AgentProvider);
                  setWantedAccount(null);
                }}
                value={agent}
              >
                {agentProviders.map((item) => (
                  <option key={item} value={item}>
                    {agentNames[item]}
                  </option>
                ))}
              </select>
              {options.length > 0 ? (
                <select
                  aria-label="Account"
                  disabled={pending || isActive}
                  onChange={(event) => setWantedAccount(event.target.value)}
                  value={account ?? unchosen}
                >
                  {account === null ? (
                    <option disabled value={unchosen}>
                      Choose an account
                    </option>
                  ) : null}
                  {options.map((item) => (
                    <option disabled={item.disabled} key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              ) : (
                <Link href="/settings/providers">Add an account</Link>
              )}
              <button disabled={pending || isActive || !loadedProviders} onClick={startAgent} type="button">
                Start session
              </button>
              <button
                className="secondary-button"
                disabled={pending || !canResume || !loadedProviders}
                onClick={resumeAgent}
                type="button"
              >
                Resume
              </button>
              <button
                className="secondary-button"
                disabled={pending || !session || session.status === "STOPPED"}
                onClick={stopAgent}
                type="button"
              >
                Stop
              </button>
            </div>
          </div>

          {error ? <p className="form-error" role="alert">{error}</p> : null}
          {accountsFailed ? (
            <p className="form-error" role="alert">
              Your accounts could not be loaded. Reload the page to start a session.
            </p>
          ) : null}

          {problems.length > 0 ? (
            <div className="agent-diagnostics" aria-label="Codex setup diagnostics">
              {problems.map((check) => (
                <div className={`agent-check agent-check-${check.status.toLowerCase()}`} key={check.id}>
                  <strong>{check.label}</strong>
                  <p>{check.message}</p>
                  {check.fix ? <small>{check.fix}</small> : null}
                </div>
              ))}
            </div>
          ) : null}

          <div className="terminal-frame">
            <div className="terminal-surface" ref={containerRef} />
            {session ? null : (
              <div className="terminal-hint">
                <h3>No session yet</h3>
                <p>
                  Choose an agent and an account above, then start a session. It keeps running
                  when you close this page.
                </p>
              </div>
            )}
          </div>

          <div aria-label="Terminal keys" className="terminal-keys" role="group">
            {terminalKeys.map((key) => (
              <button
                aria-label={key.name}
                className="tiny-button"
                disabled={!socketReady}
                key={key.label}
                onClick={() => sendKeys(key.data)}
                type="button"
              >
                {key.label}
              </button>
            ))}
          </div>

          <div className="composer">
            <textarea
              aria-label={`${activeName} prompt`}
              onChange={(event) => onPromptChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  sendPrompt();
                }
              }}
              placeholder={`Describe a task for ${activeName}`}
              rows={Math.min(10, Math.max(2, prompt.split("\n").length))}
              value={prompt}
            />
            <div>
              <p>
                {socketReady
                  ? "Ctrl or Cmd with Enter sends it."
                  : "Start or resume a session to send it."}
              </p>
              <button
                disabled={!prompt.trim() || !socketReady}
                onClick={sendPrompt}
                type="button"
              >
                <Icon name="send" />
                Send
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
