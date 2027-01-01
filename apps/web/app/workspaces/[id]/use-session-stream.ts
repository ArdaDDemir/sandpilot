import { useCallback, useEffect, useRef, useState } from "react";
import {
  agentSessionNotRunningMessage,
  type AgentSessionCard,
  type AgentSessionServerMessage
} from "@sandpilot/shared";
import { apiSocketUrl } from "../../api";
import { isLive } from "./session-model";

const maxRetryMs = 15_000;

type StreamHandlers = {
  /** The agent does not know the size of this terminal yet. */
  onConnected: () => void;
  onEnded: () => void;
  onOutput: (data: string) => void;
};

/** The terminal of a running session. The connection comes back after it was lost. */
export const useSessionStream = (session: AgentSessionCard, handlers: StreamHandlers) => {
  const { id, startedAt, workspaceId } = session;
  const [isConnected, setIsConnected] = useState(false);
  const latest = useRef(handlers);
  const socketRef = useRef<WebSocket | null>(null);
  const isOpen = isLive(session);

  useEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    let isStopped = false;
    let lastSeq = 0;
    let retryMs = 1_000;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      const socket = new WebSocket(
        apiSocketUrl(
          `/workspaces/${encodeURIComponent(workspaceId)}/agent-sessions/${encodeURIComponent(id)}/stream`
        )
      );
      socketRef.current = socket;

      socket.addEventListener("message", ({ data }) => {
        const message = JSON.parse(data as string) as AgentSessionServerMessage;

        if (message.type === "connected") {
          retryMs = 1_000;
          setIsConnected(true);
          latest.current.onConnected();
        } else if (message.type === "output") {
          // A new connection starts with output that this page may have already.
          if (message.seq === undefined || message.seq > lastSeq) {
            lastSeq = message.seq ?? lastSeq;
            latest.current.onOutput(message.data);
          }
        } else if (
          message.type === "disconnected" ||
          message.message === agentSessionNotRunningMessage
        ) {
          isStopped = true;
          latest.current.onEnded();
        }
      });
      socket.addEventListener("close", () => {
        setIsConnected(false);

        if (!isStopped) {
          timer = setTimeout(connect, retryMs);
          retryMs = Math.min(retryMs * 2, maxRetryMs);
        }
      });
    };

    connect();

    return () => {
      isStopped = true;
      clearTimeout(timer);
      socketRef.current?.close();
      socketRef.current = null;
      setIsConnected(false);
    };
  }, [id, isOpen, startedAt, workspaceId]);

  const send = useCallback((message: object) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify(message));
    }
  }, []);

  return { isConnected, send };
};
