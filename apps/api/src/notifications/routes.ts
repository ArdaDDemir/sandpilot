import type { FastifyInstance } from "fastify";
import type {
  NotificationConfigResponse,
  NotificationTestResponse
} from "@sandpilot/shared";
import { createAuthMiddleware } from "../auth/routes.js";
import type { SessionCookieOptions } from "../auth/session.js";
import type { AuthUserStore } from "../auth/types.js";
import type { PushSender } from "./push-sender.js";
import { parsePushSubscription } from "./subscription.js";
import type { PushSubscriptionStore } from "./types.js";

type NotificationRouteOptions = {
  authSecret: string;
  pushSubscriptionStore: PushSubscriptionStore;
  sendPush: PushSender;
  sessionCookie: SessionCookieOptions;
  userStore: AuthUserStore;
  vapidPublicKey: string;
};

export const registerNotificationRoutes = async (
  server: FastifyInstance,
  options: NotificationRouteOptions
) => {
  const preHandler = createAuthMiddleware(options);

  server.get(
    "/notifications/config",
    { preHandler },
    async (): Promise<NotificationConfigResponse> => ({
      publicKey: options.vapidPublicKey
    })
  );

  server.post("/notifications/subscriptions", { preHandler }, async (request, reply) => {
    const userId = request.currentUser?.id;

    if (!userId) {
      return reply.code(401).send({ error: "Authentication required" });
    }

    const parsed = parsePushSubscription(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({ error: parsed.error });
    }

    await options.pushSubscriptionStore.save(userId, parsed.subscription);

    return reply.code(204).send();
  });

  server.delete("/notifications/subscriptions", { preHandler }, async (request, reply) => {
    const userId = request.currentUser?.id;
    const endpoint = (request.body as { endpoint?: unknown } | null)?.endpoint;

    if (!userId) {
      return reply.code(401).send({ error: "Authentication required" });
    }

    if (typeof endpoint !== "string") {
      return reply.code(400).send({ error: "Endpoint is required" });
    }

    await options.pushSubscriptionStore.delete(userId, endpoint);

    return reply.code(204).send();
  });

  server.post(
    "/notifications/test",
    { preHandler },
    async (request, reply): Promise<NotificationTestResponse | undefined> => {
      const userId = request.currentUser?.id;

      if (!userId) {
        reply.code(401).send({ error: "Authentication required" });
        return undefined;
      }

      return options.sendPush(userId, {
        body: "Notifications work on this device.",
        tag: "test",
        title: "Sandpilot",
        url: "/dashboard"
      });
    }
  );
};
