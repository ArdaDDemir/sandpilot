import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AgentActivity,
  AgentChatResponse,
  AgentQuestion,
  AgentSessionCard
} from "@sandpilot/shared";
import { callApi } from "../../api";
import { mergeChat, type ChatItem } from "./chat-model";
import { createPoller } from "./poller";
import { isLive } from "./session-model";

const workingMs = 1_500;
// Output announces everything else. This only helps while the stream is down.
const waitingMs = 15_000;

type Chat = {
  activity: AgentActivity | null;
  /** The start of the run that was over when the conversation was read. */
  endedRun: string | null;
  error: string | null;
  isLoaded: boolean;
  items: ChatItem[];
  question: AgentQuestion | null;
  truncated: boolean;
};

const emptyChat: Chat = {
  activity: null,
  endedRun: null,
  error: null,
  isLoaded: false,
  items: [],
  question: null,
  truncated: false
};

/** The conversation of a session, which is read while it is on the screen. */
export const useChat = (session: AgentSessionCard, isVisible: boolean) => {
  const { id, startedAt, workspaceId } = session;
  const isRunning = isLive(session);
  const [chat, setChat] = useState(emptyChat);
  const cursor = useRef<string | null>(null);
  const poller = useRef<ReturnType<typeof createPoller> | null>(null);

  useEffect(() => {
    if (!isVisible) {
      return;
    }

    let isCurrent = true;
    const created = createPoller(async () => {
      if (document.visibilityState === "hidden") {
        return null;
      }

      const query = cursor.current ? `?cursor=${encodeURIComponent(cursor.current)}` : "";
      const result = await callApi<AgentChatResponse>(
        `/workspaces/${workspaceId}/agent-sessions/${id}/messages${query}`,
        "The conversation could not be loaded"
      );

      if (!isCurrent) {
        return null;
      }

      if (!result.ok) {
        setChat((current) => ({ ...current, error: result.message, isLoaded: true }));

        return isRunning ? waitingMs : null;
      }

      const { value } = result;
      cursor.current = value.cursor;
      setChat((current) => ({
        activity: value.activity,
        endedRun: isRunning ? null : startedAt,
        error: null,
        isLoaded: true,
        items: mergeChat(current.items, value),
        question: value.question,
        truncated: value.reset ? value.truncated : current.truncated
      }));

      return value.activity === "WORKING" ? workingMs : isRunning ? waitingMs : null;
    });
    const readWhenVisible = () => created.poke();
    poller.current = created;
    created.poke();
    document.addEventListener("visibilitychange", readWhenVisible);

    return () => {
      isCurrent = false;
      created.stop();
      poller.current = null;
      document.removeEventListener("visibilitychange", readWhenVisible);
    };
  }, [id, isRunning, isVisible, startedAt, workspaceId]);

  const read = useCallback((delay?: number) => poller.current?.poke(delay), []);

  return { chat, read };
};
