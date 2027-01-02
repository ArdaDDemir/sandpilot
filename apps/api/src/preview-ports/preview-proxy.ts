import {
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse
} from "node:http";
import type { Duplex } from "node:stream";
import type { FastifyInstance } from "fastify";
import { trackConnection } from "../auth/open-connections.js";
import { sessionCookieName } from "../auth/session.js";
import type { AuthUserStore } from "../auth/types.js";
import {
  createPreviewToken,
  previewCookieName,
  previewIdFromHost,
  previewOriginFor,
  previewSessionPath,
  previewSessionSeconds,
  verifyPreviewToken,
  type PreviewDomain
} from "./preview-domain.js";
import { PreviewAgent, type OpenPreviewTunnel } from "./preview-tunnel.js";
import type { PreviewPortStore } from "./types.js";

type PreviewProxyOptions = {
  authSecret: string;
  domain: PreviewDomain;
  log: { error(details: object, message: string): void };
  openTunnel: OpenPreviewTunnel;
  previewPortStore: PreviewPortStore;
  publicApiUrl: string;
  userStore: AuthUserStore;
};

type Target = {
  containerId: string;
  internalPort: number;
  origin: string;
  sessionId: string;
};

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const sandpilotCookies = new Set([sessionCookieName, previewCookieName]);

const connectionHeaders = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "upgrade"
]);

const cookieName = (cookie: string) => cookie.split("=")[0]?.trim() ?? "";

const readCookie = (header: string | undefined, name: string) =>
  header
    ?.split(";")
    .find((cookie) => cookieName(cookie) === name)
    ?.split("=")
    .slice(1)
    .join("=")
    .trim();

/** Workspace code must never see the cookies that sign the user in to Sandpilot. */
export const workspaceCookies = (header: string | undefined) =>
  header
    ?.split(";")
    .filter((cookie) => !sandpilotCookies.has(cookieName(cookie)))
    .join(";")
    .trim() || undefined;

/**
 * Dev servers such as Vite and Next.js refuse unknown hosts and origins, so the
 * request looks like a local one.
 */
export const workspaceRequestHeaders = (
  headers: IncomingHttpHeaders,
  { internalPort, origin }: Pick<Target, "internalPort" | "origin">
): OutgoingHttpHeaders => {
  const local = `http://localhost:${internalPort}`;
  const output: OutgoingHttpHeaders = {};

  for (const [name, value] of Object.entries(headers)) {
    if (!connectionHeaders.has(name) && name !== "forwarded" && name !== "x-forwarded-host") {
      output[name] = value;
    }
  }

  output.host = `localhost:${internalPort}`;

  if (headers.origin === origin) {
    output.origin = local;
  }

  if (headers.referer?.startsWith(`${origin}/`)) {
    output.referer = local + headers.referer.slice(origin.length);
  }

  const cookie = workspaceCookies(headers.cookie);

  if (cookie) {
    output.cookie = cookie;
  } else {
    delete output.cookie;
  }

  return output;
};

export const previewResponseHeaders = (
  headers: IncomingHttpHeaders,
  { internalPort, origin }: Pick<Target, "internalPort" | "origin">
): OutgoingHttpHeaders => {
  const output: OutgoingHttpHeaders = {};

  for (const [name, value] of Object.entries(headers)) {
    // Clear-Site-Data reaches cookies of the whole parent domain.
    if (
      !connectionHeaders.has(name) &&
      name !== "transfer-encoding" &&
      name !== "clear-site-data"
    ) {
      output[name] = value;
    }
  }

  const cookies = headers["set-cookie"]?.filter(
    (cookie) => !sandpilotCookies.has(cookieName(cookie))
  );

  if (cookies?.length) {
    output["set-cookie"] = cookies;
  } else {
    delete output["set-cookie"];
  }

  const location = /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d+)(?=[/?#]|$)/i.exec(
    headers.location ?? ""
  );

  if (location && Number(location[1]) === internalPort) {
    output.location = origin + (headers.location ?? "").slice(location[0].length);
  }

  return output;
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);

const sendPage = (
  response: ServerResponse,
  statusCode: number,
  title: string,
  body: string
) => {
  if (response.headersSent) {
    response.destroy();
    return;
  }

  response.writeHead(statusCode, {
    "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    "content-type": "text/html; charset=utf-8"
  });
  response.end(
    `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:1rem/1.5 system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem"><h1 style="font-size:1.25rem">${title}</h1><p>${body}</p></body></html>`
  );
};

export const createPreviewProxy = (options: PreviewProxyOptions) => {
  const { authSecret, domain, log, openTunnel, previewPortStore, userStore } = options;
  const agent = new PreviewAgent(openTunnel);
  const upgradedSockets = new Set<Duplex>();

  /** The access of a preview, unless the user has logged out since. */
  const readAccess = async (
    token: string | undefined,
    previewPortId: string,
    use: "cookie" | "open"
  ) => {
    const access = await verifyPreviewToken(token, previewPortId, use, authSecret);

    return access && !(await userStore.hasSessionEnded?.(access.sessionId)) ? access : null;
  };

  const findTarget = async (
    request: IncomingMessage,
    previewPortId: string
  ): Promise<Target | "missing" | "unauthenticated"> => {
    const access = await readAccess(
      readCookie(request.headers.cookie, previewCookieName),
      previewPortId,
      "cookie"
    );

    if (!access) {
      return "unauthenticated";
    }

    const previewPort = await previewPortStore.findForUser(access.userId, previewPortId);

    return previewPort?.containerId
      ? {
          containerId: previewPort.containerId,
          internalPort: previewPort.internalPort,
          origin: previewOriginFor(domain, previewPortId),
          sessionId: access.sessionId
        }
      : "missing";
  };

  /** Other sites, and other previews, must not act with this preview's cookie. */
  const isForeignOrigin = (request: IncomingMessage, previewPortId: string) =>
    request.headers.origin !== undefined &&
    request.headers.origin !== previewOriginFor(domain, previewPortId);

  const startSession = async (
    request: IncomingMessage,
    response: ServerResponse,
    previewPortId: string
  ) => {
    const token = new URL(request.url ?? "/", "http://preview").searchParams.get("token");
    const access = await readAccess(token ?? undefined, previewPortId, "open");

    if (!access) {
      sendSignIn(response, previewPortId);
      return;
    }

    const cookie = await createPreviewToken(
      { previewPortId, ...access },
      "cookie",
      authSecret
    );
    // The dashboard shows previews in a frame, which is another site to the browser.
    // Safari refuses secure cookies on http://localhost, and there takes the second one.
    const attributes = [
      ...(domain.secure ? ["Secure; SameSite=None; Partitioned"] : []),
      ...(domain.protocol === "http:" ? ["SameSite=Lax"] : [])
    ];

    response.writeHead(302, {
      "cache-control": "no-store",
      location: "/",
      "referrer-policy": "no-referrer",
      "set-cookie": attributes.map(
        (attribute) =>
          `${previewCookieName}=${cookie}; Path=/; Max-Age=${previewSessionSeconds}; HttpOnly; ${attribute}`
      )
    });
    response.end();
  };

  const sendSignIn = (response: ServerResponse, previewPortId: string) => {
    const url = `${options.publicApiUrl.replace(/\/+$/, "")}/preview-sessions/${previewPortId}`;

    sendPage(
      response,
      401,
      "Sign in to see this preview",
      `Sign in to Sandpilot in this browser, then <a href="${escapeHtml(url)}">open the preview</a>.`
    );
  };

  const forward = (
    request: IncomingMessage,
    response: ServerResponse,
    target: Target,
    mayRetry: boolean
  ) => {
    const upstream = httpRequest({
      agent,
      headers: workspaceRequestHeaders(request.headers, target),
      host: target.containerId,
      method: request.method,
      path: request.url,
      port: target.internalPort
    });

    upstream.on("response", (upstreamResponse) => {
      response.writeHead(
        upstreamResponse.statusCode ?? 502,
        previewResponseHeaders(upstreamResponse.headers, target)
      );
      // Streams such as server-sent events may send nothing else for a while.
      response.flushHeaders();
      upstreamResponse.on("error", () => response.destroy());
      upstreamResponse.pipe(response);
    });
    upstream.on("error", (error: NodeJS.ErrnoException) => {
      if (response.destroyed) {
        return;
      }

      // The dev server can close an idle connection just as it is used again.
      if (mayRetry && upstream.reusedSocket && !response.headersSent) {
        forward(request, response, target, false);
        return;
      }

      log.error({ code: error.code, port: target.internalPort }, "preview request failed");
      sendPage(
        response,
        502,
        "The app did not answer",
        `Nothing usable answered on port ${target.internalPort} in the workspace. Start the dev server, then reload.`
      );
    });
    response.once("close", () => upstream.destroy());

    if (mayRetry) {
      upstream.end();
    } else if (request.readableEnded) {
      upstream.end();
    } else {
      request.pipe(upstream);
    }
  };

  const handleRequest = async (
    request: IncomingMessage,
    response: ServerResponse,
    previewPortId: string
  ) => {
    if (request.url?.split("?")[0] === previewSessionPath) {
      await startSession(request, response, previewPortId);
      return;
    }

    if (
      !safeMethods.has(request.method ?? "") &&
      isForeignOrigin(request, previewPortId)
    ) {
      sendPage(response, 403, "Request refused", "It came from another site.");
      return;
    }

    const target = await findTarget(request, previewPortId);

    if (target === "unauthenticated") {
      sendSignIn(response, previewPortId);
    } else if (target === "missing") {
      sendPage(response, 404, "Preview not found", "It was removed from the workspace.");
    } else {
      const hasBody =
        request.headers["transfer-encoding"] !== undefined ||
        Number(request.headers["content-length"] ?? 0) > 0;

      if (response.destroyed) {
        return;
      }

      // An answer can stay open, for example with server-sent events.
      response.once(
        "close",
        trackConnection(target.sessionId, () => response.destroy())
      );

      if (response.destroyed) {
        return;
      }

      if (!hasBody) {
        request.resume();
      }

      forward(request, response, target, !hasBody && safeMethods.has(request.method ?? ""));
    }
  };

  const refuseUpgrade = (socket: Duplex, status: string) => {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };

  const handleUpgrade = async (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    previewPortId: string
  ) => {
    socket.on("error", () => socket.destroy());
    upgradedSockets.add(socket);
    socket.once("close", () => upgradedSockets.delete(socket));

    if (isForeignOrigin(request, previewPortId)) {
      refuseUpgrade(socket, "403 Forbidden");
      return;
    }

    const target = await findTarget(request, previewPortId);

    if (typeof target === "string") {
      refuseUpgrade(socket, target === "missing" ? "404 Not Found" : "401 Unauthorized");
      return;
    }

    if (socket.destroyed) {
      return;
    }

    socket.once(
      "close",
      trackConnection(target.sessionId, () => socket.destroy())
    );

    if (socket.destroyed) {
      return;
    }

    const upstream = httpRequest({
      createConnection: () => openTunnel(target) as never,
      headers: {
        ...workspaceRequestHeaders(request.headers, target),
        connection: "Upgrade",
        upgrade: request.headers.upgrade
      },
      method: request.method,
      path: request.url
    });

    upstream.on("upgrade", (response, upstreamSocket, upstreamHead) => {
      const headers = Object.entries(previewResponseHeaders(response.headers, target))
        .flatMap(([name, value]) => [value].flat().map((item) => `${name}: ${item}`));

      socket.write(
        [
          "HTTP/1.1 101 Switching Protocols",
          "connection: Upgrade",
          `upgrade: ${response.headers.upgrade ?? "websocket"}`,
          ...headers,
          "",
          ""
        ].join("\r\n")
      );
      socket.write(upstreamHead);
      upstreamSocket.write(head);
      upstreamSocket.on("error", () => socket.destroy());
      upstreamSocket.on("close", () => socket.destroy());
      socket.on("close", () => upstreamSocket.destroy());
      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);
    });
    upstream.on("response", (response) => {
      response.resume();
      refuseUpgrade(socket, `${response.statusCode ?? 502} ${response.statusMessage ?? ""}`);
    });
    upstream.on("error", () => refuseUpgrade(socket, "502 Bad Gateway"));
    socket.on("close", () => upstream.destroy());
    upstream.end();
  };

  return {
    /** Takes over everything that is sent to a preview hostname. */
    attach(server: FastifyInstance) {
      server.addHook("onRequest", async (request, reply) => {
        const previewPortId = previewIdFromHost(domain, request.headers.host);

        if (!previewPortId) {
          return;
        }

        reply.hijack();
        await handleRequest(request.raw, reply.raw, previewPortId).catch(
          (error: unknown) => {
            log.error({ error }, "preview proxy failed");
            sendPage(reply.raw, 500, "Preview failed", "See the API log for details.");
          }
        );
      });

      // The WebSocket plugin listens to the same event and would answer 404 first.
      const emit = server.server.emit.bind(server.server) as (
        ...args: unknown[]
      ) => boolean;

      server.server.emit = ((event: string, ...args: unknown[]) => {
        const request = args[0] as IncomingMessage;
        const previewPortId =
          event === "upgrade" ? previewIdFromHost(domain, request.headers.host) : null;

        if (!previewPortId) {
          return emit(event, ...args);
        }

        const socket = args[1] as Duplex;

        handleUpgrade(request, socket, args[2] as Buffer, previewPortId).catch(
          (error: unknown) => {
            log.error({ error }, "preview proxy failed");
            socket.destroy();
          }
        );

        return true;
      }) as Server["emit"];
    },
    /** Open WebSockets would otherwise keep the server from closing. */
    close() {
      agent.destroy();

      for (const socket of upgradedSockets) {
        socket.destroy();
      }
    }
  };
};
