import { sendNotification, WebPushError } from "web-push";
import type {
  PushMessage,
  PushSubscriptionRecord,
  PushSubscriptionStore
} from "./types.js";
import type { VapidKeys } from "./vapid.js";

export type DeliverPush = (
  subscription: PushSubscriptionRecord,
  payload: string
) => Promise<{ statusCode: number }>;

export type PushSender = (
  userId: string,
  message: PushMessage
) => Promise<{ failed: number; sent: number }>;

const projectUrl = "https://github.com/ArdaDDemir/sandpilot";

/** The payload is encrypted for the browser, so the push service cannot read it. */
export const createWebPushDelivery =
  (vapid: VapidKeys, dashboardUrl: string): DeliverPush =>
  async (subscription, payload) => {
    try {
      return await sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { auth: subscription.auth, p256dh: subscription.p256dh }
        },
        payload,
        {
          TTL: 3_600,
          timeout: 10_000,
          urgency: "high",
          vapidDetails: {
            ...vapid,
            // Push services ask for a contact address, and some refuse localhost.
            subject: dashboardUrl.startsWith("https://") ? dashboardUrl : projectUrl
          }
        }
      );
    } catch (error) {
      if (error instanceof WebPushError) {
        return { statusCode: error.statusCode };
      }

      throw error;
    }
  };

export const createPushSender = ({
  deliver,
  log,
  store
}: {
  deliver: DeliverPush;
  log: { warn(details: object, message: string): void };
  store: PushSubscriptionStore;
}): PushSender => {
  const sendOne = async (
    userId: string,
    subscription: PushSubscriptionRecord,
    payload: string
  ) => {
    // The path of an endpoint is a secret address, so logs contain the host only.
    const pushService = new URL(subscription.endpoint).hostname;

    try {
      const { statusCode } = await deliver(subscription, payload);

      if (statusCode === 404 || statusCode === 410) {
        await store.delete(userId, subscription.endpoint);
        return false;
      }

      if (statusCode >= 300) {
        log.warn({ pushService, statusCode }, "push service refused a notification");
        return false;
      }

      return true;
    } catch (error) {
      log.warn(
        { pushService, reason: error instanceof Error ? error.name : "unknown" },
        "failed to send a notification"
      );
      return false;
    }
  };

  return async (userId, message) => {
    const payload = JSON.stringify(message);
    const results = await Promise.all(
      (await store.listForUser(userId)).map((subscription) =>
        sendOne(userId, subscription, payload)
      )
    );
    const sent = results.filter(Boolean).length;

    return { failed: results.length - sent, sent };
  };
};
