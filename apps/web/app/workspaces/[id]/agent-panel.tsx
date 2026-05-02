"use client";

import { useEffect, useRef, useState } from "react";
import type {
  AgentSessionCard,
  AgentSessionResponse,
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

export function AgentPanel({ workspaceId }: AgentPanelProps) {
  const socketRef = useRef<WebSocket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [lines, setLines] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticCheck[]>([]);
  const [session, setSession] = useState<AgentSessionCard | null>(null);
  const [status, setStatus] = useState("Idle");

  useEffect(() => {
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

    void loadDiagnostics();

    return () => {
      socketRef.current?.close();
    };
  }, [workspaceId]);

  const appendOutput = (data: string) => {
    setLines((current) => [...current, data].slice(-600));
  };

  const connectStream = (nextSession: AgentSessionCard) => {
    socketRef.current?.close();
    const socket = new WebSocket(agentStreamUrlFor(workspaceId, nextSession.id));
    socketRef.current = socket;

    socket.addEventListener("open", () => {
      setStatus("Connected");
    });

    socket.addEventListener("message", (message) => {
      const parsed = JSON.parse(message.data as string) as AgentSessionServerMessage;

      if (parsed.type === "connected") {
        setStatus("Codex ready");
        return;
      }

      if (parsed.type === "output") {
        appendOutput(parsed.data);
        return;
      }

      if (parsed.type === "error") {
        setError(parsed.message);
        setStatus("Disconnected");
        return;
      }

      setStatus("Disconnected");
      appendOutput(`\n${parsed.message}\n`);
    });

    socket.addEventListener("close", () => {
      setStatus("Disconnected");
    });

    socket.addEventListener("error", () => {
      setStatus("Disconnected");
      setError("Agent stream disconnected");
    });
  };

  const startCodex = async () => {
    setError(null);
    setPending(true);
    setLines([]);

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
      setSession(nextSession);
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
      setSession(nextSession);
      setStatus(nextSession.status.toLowerCase());
      appendOutput("\nCodex session stopped.\n");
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
        data: `${input}\n`
      })
    );
    setInput("");
  };

  return (
    <section className="terminal-panel" aria-label="Codex agent session">
      <div className="terminal-toolbar">
        <div>
          <h2>Agent</h2>
          <p>{status}</p>
        </div>
        <div className="provider-actions">
          <button disabled={pending || session?.status === "RUNNING"} onClick={startCodex} type="button">
            Start Codex Session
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

      <pre className="agent-output" aria-live="polite">
        {lines.length > 0 ? lines.join("") : "Codex output will appear here."}
      </pre>

      <div className="agent-input-row">
        <textarea
          aria-label="Codex prompt"
          onChange={(event) => setInput(event.target.value)}
          placeholder="Send a prompt to Codex"
          rows={3}
          value={input}
        />
        <button
          disabled={!input.trim() || socketRef.current?.readyState !== WebSocket.OPEN}
          onClick={sendPrompt}
          type="button"
        >
          Send
        </button>
      </div>
    </section>
  );
}
