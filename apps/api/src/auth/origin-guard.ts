import type { RuntimeConfig } from "@sandpilot/config";
import type { FastifyInstance } from "fastify";

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

const originOf = (value: string) => {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};

/**
 * Session cookies are attached by the browser no matter which page makes the
 * request, and CORS does not apply to WebSocket upgrades. Two checks close that:
 *
 * 1. State-changing requests and WebSocket upgrades that carry an Origin must
 *    come from the dashboard.
 * 2. Workspace previews are served from the API origin. Code running in a
 *    preview must not be able to read the rest of the API with the user's
 *    session, so same-origin browser requests are limited to preview routes.
 *
 * Non-browser clients send neither header and are unaffected.
 */
export const registerOriginGuard = (
  server: FastifyInstance,
  config: Pick<RuntimeConfig, "corsOrigin" | "publicApiUrl">
) => {
  const webOrigin = originOf(config.corsOrigin);
  const sharesOriginWithWeb = originOf(config.publicApiUrl) === webOrigin;

  server.addHook("onRequest", async (request, reply) => {
    const { origin, upgrade } = request.headers;
    const isWebSocket = upgrade?.toLowerCase() === "websocket";
    const needsTrustedOrigin = isWebSocket || !safeMethods.has(request.method);

    if (needsTrustedOrigin && origin && origin !== webOrigin) {
      return reply.code(403).send({ error: "Origin is not allowed" });
    }

    const isPreviewRoute = request.routeOptions.url?.startsWith("/previews/");

    if (
      !sharesOriginWithWeb &&
      !isPreviewRoute &&
      request.headers["sec-fetch-site"] === "same-origin"
    ) {
      return reply.code(403).send({ error: "Origin is not allowed" });
    }
  });
};
