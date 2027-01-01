"use client";

import { useEffect, useRef, useState } from "react";
import { limitTerminalRepeats, type TerminalServerMessage } from "@sandpilot/shared";
import { apiSocketUrl } from "../../api";
import { terminalOptions } from "../../terminal-theme";

type TerminalPanelProps = {
  workspaceId: string;
};

const terminalUrlFor = (workspaceId: string) =>
  apiSocketUrl(`/workspaces/${encodeURIComponent(workspaceId)}/terminal`);

export function TerminalPanel({ workspaceId }: TerminalPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const [connectionKey, setConnectionKey] = useState(0);
  const [status, setStatus] = useState("Connecting...");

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

      const terminal = new Terminal({ ...terminalOptions, convertEol: true });
      const fitAddon = new FitAddon();
      const socket = new WebSocket(terminalUrlFor(workspaceId));
      socketRef.current = socket;

      limitTerminalRepeats(terminal);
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

      socket.addEventListener("message", (message) => {
        const parsed = JSON.parse(message.data as string) as TerminalServerMessage;

        if (parsed.type === "connected") {
          setStatus("Connected");
          // Sizes sent before the shell exists are dropped.
          sendResize();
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

      resizeObserver = new ResizeObserver(([entry]) => {
        // Hidden behind another tab: keep the last real size.
        if (!entry?.contentRect.width) {
          return;
        }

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
          <p role="status">{status}</p>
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

