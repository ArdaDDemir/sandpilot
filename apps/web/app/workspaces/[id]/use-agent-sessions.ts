import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AgentSessionCard,
  AgentSessionsResponse,
  WorkspaceWorktreesResponse
} from "@sandpilot/shared";
import { callApi } from "../../api";
import { isLive } from "./session-model";

const liveRefreshMs = 5_000;
const idleRefreshMs = 30_000;

export type AgentSessions = {
  error: string | null;
  /** Null when the project folder has no Git repository, and until they are loaded. */
  folders: WorkspaceWorktreesResponse | null;
  /** Null until they are loaded. */
  sessions: AgentSessionCard[] | null;
  put: (session: AgentSessionCard) => void;
  refresh: () => Promise<void>;
  refreshFolders: () => Promise<void>;
};

/** The sessions of a workspace, which several tabs and devices can change. */
export const useAgentSessions = (workspaceId: string, isRunning: boolean): AgentSessions => {
  const [error, setError] = useState<string | null>(null);
  const [folders, setFolders] = useState<WorkspaceWorktreesResponse | null>(null);
  const [sessions, setSessions] = useState<AgentSessionCard[] | null>(null);
  // An answer that was on its way during a change must not undo it.
  const changes = useRef(0);

  const refresh = useCallback(async () => {
    const before = changes.current;
    const result = await callApi<AgentSessionsResponse>(
      `/workspaces/${workspaceId}/agent-sessions`,
      "The sessions could not be loaded"
    );

    setError(result.ok ? null : result.message);

    if (result.ok && before === changes.current) {
      setSessions(result.value.agentSessions);
    }
  }, [workspaceId]);

  const refreshFolders = useCallback(async () => {
    const result = await callApi<WorkspaceWorktreesResponse>(
      `/workspaces/${workspaceId}/git/worktrees`,
      "The folders could not be loaded"
    );

    // Without a code, the request failed and says nothing about the folders.
    setFolders((current) => (result.ok ? result.value : result.code ? null : current));
  }, [workspaceId]);

  const put = useCallback((session: AgentSessionCard) => {
    changes.current += 1;
    setSessions((current) => {
      const others = current ?? [];

      return others.some(({ id }) => id === session.id)
        ? others.map((item) => (item.id === session.id ? session : item))
        : [session, ...others];
    });
  }, []);

  useEffect(() => {
    if (isRunning) {
      void refresh();
    }
  }, [isRunning, refresh]);

  const hasLive = sessions?.some(isLive) ?? false;

  useEffect(() => {
    if (!isRunning) {
      return;
    }

    const refreshVisible = () => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    };
    const timer = setInterval(refreshVisible, hasLive ? liveRefreshMs : idleRefreshMs);
    document.addEventListener("visibilitychange", refreshVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [hasLive, isRunning, refresh]);

  return { error, folders, put, refresh, refreshFolders, sessions };
};
