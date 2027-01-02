import WebSocket from "ws";
import { agentNames, type AgentSessionNotice } from "@sandpilot/shared";
import { runnerAuthHeaders } from "../runner/client.js";
import type { PushSender } from "./push-sender.js";
import type { NoticeSubject, PushMessage } from "./types.js";

type NoticeLog = {
  error(details: object, message: string): void;
  warn(details: object, message: string): void;
};

/** Returns a function that stops listening. */
export type SubscribeToAgentNotices = (
  onNotice: (notice: AgentSessionNotice) => void,
  log: NoticeLog
) => () => void;

const maxRetryMs = 30_000;
const pingMs = 30_000;

/** Keeps one connection to the runner, which sees agents even when no browser is open. */
export const createRunnerNoticeSubscription =
  (runnerUrl: string, runnerToken: string | undefined, firstRetryMs = 1_000): SubscribeToAgentNotices =>
  (onNotice, log) => {
    const url = `${runnerUrl.replace(/^http/, "ws").replace(/\/+$/, "")}/rpc/agent-sessions/notices`;
    let retryMs = firstRetryMs;
    let socket: WebSocket | null = null;
    let stopped = false;
    let timer: NodeJS.Timeout | null = null;

    const connect = () => {
      const current = new WebSocket(url, { headers: runnerAuthHeaders(runnerToken) });
      let alive = true;
      // A runner host that disappears does not close the connection.
      const heartbeat = setInterval(() => {
        if (!alive) {
          current.terminate();
          return;
        }

        alive = false;

        if (current.readyState === WebSocket.OPEN) {
          current.ping();
        }
      }, pingMs);
      heartbeat.unref();
      socket = current;

      current.on("open", () => {
        alive = true;
        retryMs = firstRetryMs;
      });
      current.on("pong", () => {
        alive = true;
      });
      current.on("message", (raw) => {
        try {
          onNotice(JSON.parse(raw.toString()) as AgentSessionNotice);
        } catch (error) {
          log.error({ error }, "failed to read an agent notice");
        }
      });
      current.on("error", (error) => {
        // Later attempts fail for the same reason, so they are not logged again.
        if (!stopped && retryMs === firstRetryMs) {
          log.warn(
            { reason: error.message },
            "agent notices from the runner are not available, trying again"
          );
        }
      });
      current.on("close", () => {
        clearInterval(heartbeat);

        if (!stopped) {
          timer = setTimeout(connect, retryMs);
          timer.unref();
          retryMs = Math.min(retryMs * 2, maxRetryMs);
        }
      });
    };

    connect();

    return () => {
      stopped = true;

      if (timer) {
        clearTimeout(timer);
      }

      socket?.terminate();
    };
  };

const noticeTexts = {
  asking: "has a question for you",
  attention: "is waiting for you",
  ended: "session ended"
};

/** Contains no agent output and no task, because lock screens show notifications. */
export const pushMessageFor = (
  notice: AgentSessionNotice,
  subject: NoticeSubject
): PushMessage => ({
  body: [subject.workspaceName, subject.branchName].filter(Boolean).join(", "),
  tag: notice.agentSessionId,
  title: `${agentNames[subject.provider]} ${
    noticeTexts[notice.type === "attention" && notice.asking ? "asking" : notice.type]
  }`,
  url: `/workspaces/${encodeURIComponent(subject.workspaceId)}#agent/${encodeURIComponent(
    notice.agentSessionId
  )}`
});

export const createAgentNoticeHandler =
  ({
    findSubject,
    log,
    markSessionStopped,
    sendPush
  }: {
    findSubject: (agentSessionId: string) => Promise<NoticeSubject | null>;
    log: NoticeLog;
    markSessionStopped: (agentSessionId: string) => Promise<unknown>;
    sendPush: PushSender;
  }) =>
  async (notice: AgentSessionNotice) => {
    try {
      const subject = await findSubject(notice.agentSessionId);

      if (!subject) {
        return;
      }

      if (notice.type === "ended") {
        await markSessionStopped(notice.agentSessionId);
      }

      // Stopping a workspace also ends its agent, and the user knows about that.
      if (subject.workspaceStatus === "RUNNING") {
        await sendPush(subject.userId, pushMessageFor(notice, subject));
      }
    } catch (error) {
      log.error(
        { agentSessionId: notice.agentSessionId, error },
        "failed to handle an agent notice"
      );
    }
  };
