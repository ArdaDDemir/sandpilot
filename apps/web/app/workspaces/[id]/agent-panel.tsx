"use client";

import { useEffect, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import type {
  AgentSessionCard,
  AgentSessionEventsResponse,
  AgentSessionResponse,
  AgentSessionsResponse,
  AgentSessionServerMessage,
  CodexWorkspaceDiagnosticsResponse,
  DiagnosticCheck
} from "@sandpilot/shared";

type AgentPanelProps = {
  workspaceId: string;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const agentStreamUrlFor = (workspaceId: string, sessionId: string) => {
  const baseUrl = apiUrl
    .replace(/^http:/, "ws:")
    .replace(/^https:/, "wss:")
    .replace(/\/+$/, "");

  return `${baseUrl}/workspaces/${encodeURIComponent(
    workspaceId
  )}/agent-sessions/${encodeURIComponent(sessionId)}/stream`;
};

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

export function AgentPanel({ workspaceId }: AgentPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fitTerminalRef = useRef<() => void>(() => undefined);
  const socketRef = useRef<WebSocket | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticCheck[]>([]);
  const [sessions, setSessions] = useState<AgentSessionCard[]>([]);
  const [session, setSession] = useState<AgentSessionCard | null>(null);
  const [socketReady, setSocketReady] = useState(false);
  const [status, setStatus] = useState("Idle");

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
        setStatus("Codex ready");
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
        if (parsed.message === "Codex session is not running") {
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

      const terminal = new Terminal({
        cols: 100,
        cursorBlink: true,
        fontFamily: "SFMono-Regular, Consolas, Liberation Mono, monospace",
        fontSize: 13,
        rows: 24,
        theme: {
          background: "#17201b",
          foreground: "#f7f4ee"
        }
      });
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

    let terminalCleanup: (() => void) | undefined;
    void startTerminal().then((cleanup) => {
      terminalCleanup = cleanup;
      void refreshSessions();
    });
    void loadDiagnostics();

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

  const startCodex = async () => {
    setError(null);
    setPending(true);
    terminalRef.current?.clear();

    try {
      const response = await fetch(`${apiUrl}/workspaces/${workspaceId}/agent-sessions`, {
        body: JSON.stringify({
          provider: "CODEX"
        }),
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        method: "POST"
      });
      const body = (await response.json()) as
        | AgentSessionResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        const errorBody = body as { error?: string | { message?: string } };
        const message =
          typeof errorBody.error === "string"
            ? errorBody.error
            : errorBody.error?.message ?? "Failed to start Codex session";
        setError(message);
        setStatus("Setup required");
        return;
      }

      const nextSession = (body as AgentSessionResponse).agentSession;
      upsertSession(nextSession);
      setStatus(nextSession.status.toLowerCase());
      connectStream(nextSession);
    } finally {
      setPending(false);
    }
  };

  const resumeCodex = async () => {
    if (!session) {
      return;
    }

    setError(null);
    setPending(true);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/agent-sessions/${session.id}/resume`,
        {
          credentials: "include",
          method: "POST"
        }
      );
      const body = (await response.json()) as
        | AgentSessionResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        const errorBody = body as { error?: string | { message?: string } };
        const message =
          typeof errorBody.error === "string"
            ? errorBody.error
            : errorBody.error?.message ?? "Failed to resume Codex session";
        setError(message);
        return;
      }

      const nextSession = (body as AgentSessionResponse).agentSession;
      upsertSession(nextSession);
      setStatus(nextSession.status.toLowerCase());
      connectStream(nextSession);
    } finally {
      setPending(false);
    }
  };

  const stopCodex = async () => {
    if (!session) {
      return;
    }

    setPending(true);
    setError(null);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/agent-sessions/${session.id}/stop`,
        {
          credentials: "include",
          method: "POST"
        }
      );
      const body = (await response.json()) as AgentSessionResponse | { error?: string };

      if (!response.ok) {
        setError("error" in body && body.error ? body.error : "Failed to stop session");
        return;
      }

      socketRef.current?.close();
      const nextSession = (body as AgentSessionResponse).agentSession;
      upsertSession(nextSession);
      setStatus(nextSession.status.toLowerCase());
      terminalRef.current?.writeln("\r\nCodex session stopped.");
    } finally {
      setPending(false);
    }
  };

  const sendPrompt = () => {
    if (!input.trim() || socketRef.current?.readyState !== WebSocket.OPEN) {
      return;
    }

    socketRef.current.send(
      JSON.stringify({
        type: "input",
        data: `${input}\r`
      })
    );
    setInput("");
  };

  const canResume =
    session?.status === "STOPPED" && Boolean(session.providerSessionId);

  return (
    <section className="terminal-panel" aria-label="Codex agent session">
      <div className="agent-session-layout">
        <aside className="agent-session-sidebar" aria-label="Codex session history">
          <div className="agent-sidebar-header">
            <div>
              <h2>Codex</h2>
              <p>{sessions.length} sessions</p>
            </div>
            <button disabled={pending || session?.status === "RUNNING"} onClick={startCodex} type="button">
              New
            </button>
          </div>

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
                  <strong>{item.provider} session</strong>
                  <span>{statusLabelFor(item)}</span>
                  <small>{formatSessionTime(item)}</small>
                </button>
              ))
            ) : (
              <p className="agent-session-empty">No Codex sessions yet.</p>
            )}
          </div>
        </aside>

        <div className="agent-session-main">
          <div className="terminal-toolbar">
            <div>
              <h2>Agent</h2>
              <p>{session ? `${status} - ${session.id}` : status}</p>
            </div>
            <div className="provider-actions">
              <button disabled={pending || session?.status === "RUNNING"} onClick={startCodex} type="button">
                Start Codex Session
              </button>
              <button
                className="secondary-button"
                disabled={pending || !canResume}
                onClick={resumeCodex}
                type="button"
              >
                Resume
              </button>
              <button
                className="secondary-button"
                disabled={pending || !session || session.status === "STOPPED"}
                onClick={stopCodex}
                type="button"
              >
                Stop
              </button>
            </div>
          </div>

          {error ? <p className="form-error">{error}</p> : null}

          {diagnostics.length > 0 ? (
            <div className="agent-diagnostics" aria-label="Codex setup diagnostics">
              {diagnostics.map((check) => (
                <div className={`agent-check agent-check-${check.status.toLowerCase()}`} key={check.id}>
                  <strong>{check.label}</strong>
                  <span>{check.status.toLowerCase()}</span>
                  <p>{check.message}</p>
                  {check.fix ? <small>{check.fix}</small> : null}
                </div>
              ))}
            </div>
          ) : null}

          <div className="terminal-surface" ref={containerRef} />

          <div className="agent-input-row">
            <textarea
              aria-label="Codex prompt"
              onChange={(event) => setInput(event.target.value)}
              placeholder="Send a prompt to Codex"
              rows={3}
              value={input}
            />
            <button
              disabled={!input.trim() || !socketReady}
              onClick={sendPrompt}
              type="button"
            >
              Send
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
