"use client";

import { useEffect, useRef, useState } from "react";
import type { TerminalServerMessage } from "@sandpilot/shared";

type TerminalPanelProps = {
  workspaceId: string;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const terminalUrlFor = (workspaceId: string) => {
  const baseUrl = apiUrl
    .replace(/^http:/, "ws:")
    .replace(/^https:/, "wss:")
    .replace(/\/+$/, "");

  return `${baseUrl}/workspaces/${encodeURIComponent(workspaceId)}/terminal`;
};

export function TerminalPanel({ workspaceId }: TerminalPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const [connectionKey, setConnectionKey] = useState(0);
  const [status, setStatus] = useState("Connecting");

  useEffect(() => {
    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;

    const startTerminal = async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit")
      ]);

      if (disposed || !containerRef.current) {
        return;
      }

      const terminal = new Terminal({
        convertEol: true,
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
      const socket = new WebSocket(terminalUrlFor(workspaceId));
      socketRef.current = socket;

      terminal.loadAddon(fitAddon);
      terminal.open(containerRef.current);
      fitAddon.fit();
      terminal.focus();

      const sendResize = () => {
        socket.send(
          JSON.stringify({
            type: "resize",
            cols: terminal.cols,
            rows: terminal.rows
          })
        );
      };

      socket.addEventListener("open", () => {
        setStatus("Connected");
        terminal.writeln("Connected to workspace shell.");
        sendResize();
      });

      socket.addEventListener("message", (message) => {
        const parsed = JSON.parse(message.data as string) as TerminalServerMessage;

        if (parsed.type === "connected") {
          setStatus("Shell ready");
          return;
        }

        if (parsed.type === "output") {
          terminal.write(parsed.data);
          return;
        }

        if (parsed.type === "error") {
          setStatus("Disconnected");
          terminal.writeln(`\r\n${parsed.message}`);
          return;
        }

        if (parsed.type === "disconnected") {
          setStatus("Disconnected");
          terminal.writeln(`\r\n${parsed.message}`);
        }
      });

      socket.addEventListener("close", () => {
        setStatus("Disconnected");
      });

      socket.addEventListener("error", () => {
        setStatus("Disconnected");
      });

      const dataDisposable = terminal.onData((data) => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(
            JSON.stringify({
              type: "input",
              data
            })
          );
        }
      });

      resizeObserver = new ResizeObserver(() => {
        fitAddon.fit();

        if (socket.readyState === WebSocket.OPEN) {
          sendResize();
        }
      });
      resizeObserver.observe(containerRef.current);

      return () => {
        dataDisposable.dispose();
        terminal.dispose();
        socket.close();
      };
    };

    let cleanup: (() => void) | undefined;
    void startTerminal().then((nextCleanup) => {
      cleanup = nextCleanup;
    });

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      cleanup?.();
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [connectionKey, workspaceId]);

  return (
    <section className="terminal-panel" aria-label="Workspace terminal">
      <div className="terminal-toolbar">
        <div>
          <h2>Terminal</h2>
          <p>{status}</p>
        </div>
        <button
          className="secondary-button"
          onClick={() => setConnectionKey((current) => current + 1)}
          type="button"
        >
          Reconnect
        </button>
      </div>
      <div className="terminal-surface" ref={containerRef} />
    </section>
  );
}

