"use client";

import { useEffect, useState } from "react";
import {
  disableNotifications,
  enableNotifications,
  loadNotificationState,
  sendTestNotification,
  type NotificationState
} from "./notifications";

const explanations: Record<NotificationState, string> = {
  blocked:
    "This browser blocks notifications from Sandpilot. Allow them in the site settings, then reload the page.",
  insecure: "Notifications need HTTPS, or a dashboard on localhost.",
  install:
    "On an iPhone or iPad, add Sandpilot to the home screen first: Share, then Add to Home Screen.",
  off: "Get a notification when an agent finishes, needs an answer or stops, also with this page closed.",
  on: "This device is notified when an agent finishes, needs an answer or stops.",
  unsupported: "This browser does not support push notifications."
};

const messageFrom = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : "Notifications could not be changed";

export function NotificationControl() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [state, setState] = useState<NotificationState | null>(null);

  useEffect(() => {
    loadNotificationState().then(setState, (cause: unknown) => {
      setError(messageFrom(cause));
      setState("off");
    });
  }, []);

  const run = async (action: () => Promise<void>) => {
    setError(null);
    setResult(null);
    setPending(true);

    try {
      await action();
    } catch (cause) {
      setError(messageFrom(cause));
    } finally {
      setPending(false);
    }
  };

  if (!state) {
    return null;
  }

  return (
    <section aria-label="Notifications" className="notification-control">
      <h2>Notifications</h2>
      <p className="helper-text">{explanations[state]}</p>
      {state === "off" ? (
        <button
          className="secondary-button"
          disabled={pending}
          onClick={() => run(async () => setState(await enableNotifications()))}
          type="button"
        >
          {pending ? "Turning on..." : "Turn on"}
        </button>
      ) : null}
      {state === "on" ? (
        <div className="provider-actions">
          <button
            className="tiny-button"
            disabled={pending}
            onClick={() =>
              run(async () => {
                const { sent } = await sendTestNotification();
                setResult(
                  sent > 0
                    ? "Test sent."
                    : "The push service did not accept the test. Turn notifications off and on again."
                );
              })
            }
            type="button"
          >
            Send a test
          </button>
          <button
            className="tiny-button"
            disabled={pending}
            onClick={() =>
              run(async () => {
                await disableNotifications();
                setState("off");
              })
            }
            type="button"
          >
            Turn off
          </button>
        </div>
      ) : null}
      {result ? <p role="status">{result}</p> : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
