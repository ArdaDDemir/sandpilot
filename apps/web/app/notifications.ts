import type {
  NotificationConfigResponse,
  NotificationTestResponse
} from "@sandpilot/shared";
import { apiUrl, errorMessageFrom } from "./api";

export type NotificationState = "blocked" | "insecure" | "install" | "off" | "on" | "unsupported";

const request = async (path: string, method: string, body?: unknown) => {
  const response = await fetch(`${apiUrl}/notifications/${path}`, {
    ...(body
      ? {
          body: JSON.stringify(body),
          headers: {
            "Content-Type": "application/json"
          }
        }
      : {}),
    credentials: "include",
    method
  });

  if (!response.ok) {
    throw new Error(
      errorMessageFrom(
        await response.json().catch(() => null),
        "Notifications could not be changed"
      )
    );
  }

  return response;
};

const currentSubscription = async () => {
  const registration = await navigator.serviceWorker?.getRegistration("/");

  return (await registration?.pushManager?.getSubscription()) ?? null;
};

const serverKey = async () => {
  const response = await request("config", "GET");
  const { publicKey } = (await response.json()) as NotificationConfigResponse;

  return publicKey;
};

const toBase64Url = (value: ArrayBuffer | null | undefined) =>
  btoa(String.fromCharCode(...new Uint8Array(value ?? new ArrayBuffer(0))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

/** Chrome waits without an end when a firewall blocks its push service. */
const withTimeout = <Value>(promise: Promise<Value>) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      window.setTimeout(
        () =>
          reject(
            new Error("The push service of this browser did not answer. Check the network.")
          ),
        20_000
      );
    })
  ]);

const subscribe = async () => {
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });

  const registration = await navigator.serviceWorker.ready;
  const publicKey = await serverKey();
  let subscription = await registration.pushManager.getSubscription();

  // The key changes with AUTH_SECRET, and push services refuse the old one.
  if (
    subscription &&
    toBase64Url(subscription.options.applicationServerKey) !== publicKey
  ) {
    await subscription.unsubscribe();
    subscription = null;
  }

  subscription ??= await withTimeout(
    registration.pushManager.subscribe({
      applicationServerKey: publicKey,
      userVisibleOnly: true
    })
  );
  await request("subscriptions", "POST", subscription.toJSON());
};

const isIos = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  // iPadOS reports itself as a Mac.
  (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

/** Also renews the subscription, because the browser or the server may have lost it. */
export const loadNotificationState = async (): Promise<NotificationState> => {
  if (!window.isSecureContext) {
    return "insecure";
  }

  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) {
    return isIos() ? "install" : "unsupported";
  }

  if (Notification.permission === "denied") {
    return "blocked";
  }

  if (Notification.permission !== "granted" || !(await currentSubscription())) {
    return "off";
  }

  await subscribe();
  return "on";
};

export const enableNotifications = async (): Promise<NotificationState> => {
  const permission = await Notification.requestPermission();

  if (permission !== "granted") {
    return permission === "denied" ? "blocked" : "off";
  }

  await subscribe();
  return "on";
};

export const disableNotifications = async () => {
  const subscription = await currentSubscription();

  if (subscription) {
    await request("subscriptions", "DELETE", { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
  }
};

export const sendTestNotification = async () => {
  const response = await request("test", "POST");

  return (await response.json()) as NotificationTestResponse;
};
