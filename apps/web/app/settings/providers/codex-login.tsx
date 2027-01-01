"use client";

import { useEffect, useRef, useState } from "react";
import type { CodexAuthEvent, ProviderStatus } from "@sandpilot/shared";
import { apiUrl } from "../../api";
import { Modal } from "../../modal";
import { signInStepFrom } from "./sign-in-step";

type CodexLoginProps = {
  accountId: string;
  label: string;
  onClose: () => void;
  onStatus: (status: ProviderStatus) => void;
};

type LoginStatus = Extract<CodexAuthEvent, { type: "status" }>["status"];

const finalStatuses: Partial<Record<LoginStatus, ProviderStatus>> = {
  CANCELLED: "DISCONNECTED",
  CONNECTED: "CONNECTED",
  ERROR: "ERROR",
  TIMEOUT: "ERROR"
};

/** Follows a sign-in that runs on the server. Closing it does not stop the sign-in. */
export function CodexLogin({ accountId, label, onClose, onStatus }: CodexLoginProps) {
  const [lines, setLines] = useState<string[]>([]);
  const [message, setMessage] = useState("Waiting for the Codex CLI.");
  const [finished, setFinished] = useState<ProviderStatus | null>(null);
  const reportStatus = useRef(onStatus);
  reportStatus.current = onStatus;

  useEffect(() => {
    let done = false;
    const events = new EventSource(`${apiUrl}/providers/accounts/${accountId}/login/events`, {
      withCredentials: true
    });
    setLines([]);

    events.addEventListener("codex-auth", (raw) => {
      const event = JSON.parse(raw.data) as CodexAuthEvent;

      if (event.type === "output") {
        setLines((current) => [...current, event.line]);
        return;
      }

      const status = finalStatuses[event.status];
      setMessage(event.message);

      if (status) {
        done = true;
        events.close();
        setFinished(status);
        reportStatus.current(status);
      }
    });
    events.onerror = () => {
      events.close();

      if (!done) {
        setMessage("The connection to the sign-in was lost. Close this and open it again.");
      }
    };

    return () => events.close();
  }, [accountId]);

  const step = finished ? null : signInStepFrom(lines);

  return (
    <Modal onClose={onClose} title={`Sign in to ${label}`}>
      {step ? (
        <div className="sign-in-step">
          <p>Open the page, sign in with the ChatGPT account you want, and enter this code.</p>
          <output>{step.code}</output>
          <a className="button" href={step.url} rel="noreferrer" target="_blank">
            Open the sign-in page
          </a>
        </div>
      ) : null}
      <p
        className={finished === "CONNECTED" ? "status status-connected" : undefined}
        role="status"
      >
        {finished === "CONNECTED"
          ? "Connected. You can close this."
          : step
            ? "Waiting for you to sign in."
            : message}
      </p>
      {lines.length > 0 ? (
        <details open={!step && finished !== "CONNECTED"}>
          <summary>Output of the Codex CLI</summary>
          <div className="terminal-output">
            {lines.map((line, index) => (
              <p key={index}>{line}</p>
            ))}
          </div>
        </details>
      ) : null}
    </Modal>
  );
}
