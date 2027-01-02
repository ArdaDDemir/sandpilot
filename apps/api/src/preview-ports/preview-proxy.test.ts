import assert from "node:assert/strict";
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type RequestListener
} from "node:http";
import { connect, type AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { test, type TestContext } from "node:test";
import { WebSocketServer, WebSocket } from "ws";
import { createSessionToken, sessionCookieName } from "../auth/session.js";
import { createApiServer } from "../server.js";
import { parsePreviewDomain, previewIdFromHost } from "./preview-domain.js";

const authSecret = "test-secret-with-at-least-32-characters";
const previewId = "cpreview0000000000000001";
const otherPreviewId = "cpreview0000000000000002";

const listen = async (context: TestContext, handler: RequestListener) => {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => {
    server.closeAllConnections();
    server.close();
  });

  return { port: (server.address() as AddressInfo).port, server };
};

const setUp = async (
  context: TestContext,
  handler: RequestListener,
  onUpgrade?: (request: IncomingMessage, socket: Duplex, head: Buffer) => void
) => {
  const app = await listen(context, handler);

  if (onUpgrade) {
    app.server.on("upgrade", onUpgrade);
  }

  const ended = new Set<string>();
  const tunnels: Array<{ containerId: string; internalPort: number }> = [];
  const server = await createApiServer({
    config: {
      apiPort: 0,
      authSecret,
      corsOrigin: "http://localhost:3000",
      databaseUrl: "postgresql://example",
      previewBaseDomain: "http://localhost:4000",
      publicApiUrl: "http://localhost:4000",
      runnerPort: 4001,
      runnerUrl: "http://localhost:4001",
      sandpilotSecretsDir: ".sandpilot/test-secrets",
      workspaceImage: "sandpilot-workspace:test"
    },
    openPreviewTunnel(input) {
      tunnels.push(input);
      return connect(app.port, "127.0.0.1");
    },
    previewPortStore: {
      async create() {
        throw new Error("not used");
      },
      async deleteForWorkspace() {
        throw new Error("not used");
      },
      async findForUser(userId, id) {
        return userId === "user_1" && [previewId, otherPreviewId].includes(id)
          ? {
              containerId: "container_1",
              createdAt: new Date(),
              hostname: null,
              id,
              internalPort: 5173,
              status: "RUNNING",
              updatedAt: new Date(),
              workspaceId: "workspace_1"
            }
          : null;
      },
      async listForWorkspace() {
        return [];
      }
    },
    userStore: {
      async createUser() {
        throw new Error("not used");
      },
      async endSession(id) {
        ended.add(id);
      },
      async hasSessionEnded(id) {
        return ended.has(id);
      },
      async findUserByEmail() {
        return null;
      },
      async findUserById(id) {
        return {
          createdAt: new Date(),
          email: "user@sandpilot.local",
          id,
          name: "User",
          passwordHash: "hash",
          updatedAt: new Date()
        };
      }
    }
  });
  await server.listen({ host: "127.0.0.1", port: 0 });
  context.after(() => server.close());
  const { port } = server.server.address() as AddressInfo;

  const send = (
    path: string,
    {
      body,
      headers = {},
      host = `${previewId}.localhost:4000`,
      method = "GET"
    }: {
      body?: string;
      headers?: Record<string, string>;
      host?: string;
      method?: string;
    } = {}
  ) =>
    new Promise<{ body: string; headers: IncomingHttpHeaders; status: number }>(
      (resolve, reject) => {
        const request = httpRequest(
          { headers: { ...headers, host }, host: "127.0.0.1", method, path, port },
          (response: IncomingMessage) => {
            let text = "";
            response.setEncoding("utf8");
            response.on("data", (chunk: string) => (text += chunk));
            response.on("end", () =>
              resolve({
                body: text,
                headers: response.headers,
                status: response.statusCode ?? 0
              })
            );
          }
        );
        request.on("error", reject);
        request.end(body);
      }
    );

  const sessionCookie = `${sessionCookieName}=${await createSessionToken("user_1", authSecret)}`;
  const signIn = async (id = previewId) => {
    const opened = await send(`/preview-sessions/${id}`, {
      headers: { cookie: sessionCookie },
      host: "localhost:4000"
    });
    const location = new URL(opened.headers.location ?? "");
    const started = await send(location.pathname + location.search, { host: location.host });

    return {
      cookie: started.headers["set-cookie"]?.[0]?.split(";")[0] ?? "",
      location,
      started
    };
  };

  return { port, send, sessionCookie, signIn, tunnels };
};

test("a preview opens on its own hostname after signing in through the API", async (context) => {
  const seen: IncomingHttpHeaders[] = [];
  const { send, sessionCookie, signIn, tunnels } = await setUp(context, (request, response) => {
    seen.push(request.headers);
    response.setHeader("set-cookie", ["app=1", `${sessionCookieName}=stolen; Path=/`]);
    response.setHeader("clear-site-data", '"cookies"');
    response.end(`path ${request.url}`);
  });
  const { cookie, location, started } = await signIn();

  assert.equal(location.host, `${previewId}.localhost:4000`);
  assert.equal(started.status, 302);
  assert.match(started.headers["set-cookie"]?.[0] ?? "", /HttpOnly; Secure; SameSite=None/);
  // Safari refuses the first one on http://localhost.
  assert.match(started.headers["set-cookie"]?.[1] ?? "", /HttpOnly; SameSite=Lax$/);

  const page = await send("/assets/a%2Fb.js?x=1", {
    headers: {
      cookie: `theme=dark; ${cookie}; ${sessionCookie}`,
      origin: `http://${previewId}.localhost:4000`
    }
  });

  assert.equal(page.status, 200);
  assert.equal(page.body, "path /assets/a%2Fb.js?x=1");
  assert.deepEqual(page.headers["set-cookie"], ["app=1"]);
  assert.equal(page.headers["clear-site-data"], undefined);
  assert.equal(seen[0]?.cookie, "theme=dark");
  assert.equal(seen[0]?.host, "localhost:5173");
  assert.equal(seen[0]?.origin, "http://localhost:5173");
  assert.equal(tunnels[0]?.containerId, "container_1");
  assert.equal(tunnels[0]?.internalPort, 5173);
});

test("previews refuse missing, foreign, and dashboard credentials", async (context) => {
  let reached = 0;
  const { send, sessionCookie, signIn } = await setUp(context, (_request, response) => {
    reached += 1;
    response.end();
  });
  const { cookie } = await signIn();
  const { cookie: otherCookie } = await signIn(otherPreviewId);
  const token = cookie.slice(cookie.indexOf("=") + 1);

  assert.equal((await send("/")).status, 401);
  assert.equal((await send("/", { headers: { cookie: sessionCookie } })).status, 401);
  assert.equal((await send("/", { headers: { cookie: otherCookie } })).status, 401);
  assert.equal((await send("/__sandpilot/session?token=x")).status, 401);
  // The long-lived token must not work in a URL, or as a dashboard session.
  assert.equal((await send(`/__sandpilot/session?token=${token}`)).status, 401);
  assert.equal(
    (
      await send("/auth/me", {
        headers: { cookie: `${sessionCookieName}=${token}` },
        host: "localhost:4000"
      })
    ).status,
    401
  );
  assert.equal(
    (
      await send("/", {
        headers: { cookie, origin: `http://${otherPreviewId}.localhost:4000` },
        method: "POST"
      })
    ).status,
    403
  );
  assert.equal(reached, 0);
});

test("request bodies, redirects, and API routes keep working", async (context) => {
  const { send, signIn } = await setUp(context, (request, response) => {
    if (request.url === "/go") {
      response.writeHead(302, { location: "http://localhost:5173/next?a=1" }).end();
      return;
    }

    request.pipe(response);
  });
  const { cookie } = await signIn();
  const body = "x".repeat(300_000);
  const posted = await send("/form", { body, headers: { cookie }, method: "POST" });

  assert.equal(posted.body, body);
  assert.equal(
    (await send("/go", { headers: { cookie } })).headers.location,
    `http://${previewId}.localhost:4000/next?a=1`
  );
  const oldPath = await send(`/previews/${previewId}/x`, { host: "localhost:4000" });
  assert.equal(oldPath.headers.location, `/preview-sessions/${previewId}`);
  // The same path on the API host stays an API route.
  assert.equal(
    (await send("/health", { host: "localhost:4000" })).body,
    '{"status":"ok","service":"api"}'
  );
});

test("an app that closes idle connections or is down gives a clear result", async (context) => {
  let closeNext = false;
  const { send, signIn, tunnels } = await setUp(context, (request, response) => {
    if (request.url === "/down") {
      request.socket.destroy();
      return;
    }

    response.end("ok");

    if (closeNext) {
      setImmediate(() => request.socket.destroy());
    }
  });
  const { cookie } = await signIn();
  const headers = { cookie };

  assert.equal((await send("/", { headers })).body, "ok");
  assert.equal((await send("/", { headers })).body, "ok");
  assert.equal(tunnels.length, 1);
  closeNext = true;
  assert.equal((await send("/", { headers })).body, "ok");
  assert.equal((await send("/", { headers })).body, "ok");

  const down = await send("/down", { headers });
  assert.equal(down.status, 502);
  assert.match(down.body, /port 5173/);
});

test("WebSockets reach the app, but only from the preview itself", async (context) => {
  const sockets = new WebSocketServer({ noServer: true });
  const api = await setUp(
    context,
    (_request, response) => response.end(),
    (request, socket, head) =>
      sockets.handleUpgrade(request, socket, head, (client) =>
        client.on("message", (data) => client.send(`${request.headers.origin} ${data}`))
      )
  );
  const { cookie } = await api.signIn();
  const open = (port: number, headers: Record<string, string>) =>
    new Promise<string>((resolve) => {
      const client = new WebSocket(`ws://127.0.0.1:${port}/hmr`, "vite-hmr", {
        headers: { host: `${previewId}.localhost:4000`, ...headers }
      });
      client.on("open", () => client.send("ping"));
      client.on("message", (data) => {
        resolve(String(data));
        client.close();
      });
      client.on("unexpected-response", (_request, response) => {
        resolve(String(response.statusCode));
        response.destroy();
      });
      client.on("error", () => undefined);
    });

  const own = `http://${previewId}.localhost:4000`;
  assert.equal(await open(api.port, { origin: own }), "401");
  assert.equal(await open(api.port, { cookie, origin: "http://evil.example" }), "403");
  assert.equal(await open(api.port, { cookie, origin: own }), "http://localhost:5173 ping");
});

test("access and open connections end when the user logs out", async (context) => {
  const sockets = new WebSocketServer({ noServer: true });
  const { port, send, sessionCookie, signIn } = await setUp(
    context,
    (request, response) => {
      response.write("data: 1\n\n");

      if (request.url !== "/events") {
        response.end();
      }
    },
    (request, socket, head) => sockets.handleUpgrade(request, socket, head, () => undefined)
  );
  const api = { headers: { cookie: sessionCookie }, host: "localhost:4000" };
  const { cookie } = await signIn();
  const unused = await send(`/preview-sessions/${previewId}`, api);
  const host = `${previewId}.localhost:4000`;

  const socket = new WebSocket(`ws://127.0.0.1:${port}/hmr`, { headers: { cookie, host } });
  const socketClosed = new Promise((resolve) => socket.on("close", resolve));
  await new Promise((resolve) => socket.on("open", resolve));
  const eventsClosed = new Promise<void>((resolve) => {
    httpRequest({ headers: { cookie, host }, host: "127.0.0.1", path: "/events", port })
      .on("response", (response) => {
        response.on("error", () => undefined).on("close", resolve).resume();
        response.once("data", () => void send("/auth/logout", { ...api, method: "POST" }));
      })
      .end();
  });

  await Promise.all([socketClosed, eventsClosed]);

  const { pathname, search } = new URL(unused.headers.location ?? "");
  assert.equal((await send("/", { headers: { cookie } })).status, 401);
  assert.equal((await send(pathname + search)).status, 401);
  assert.equal((await send(`/preview-sessions/${previewId}`, api)).status, 401);
});

test("only long ids below the configured domain are previews", () => {
  const domain = parsePreviewDomain("preview.example.com");
  assert.ok(domain);
  assert.equal(previewIdFromHost(domain, `${previewId}.preview.example.com`), previewId);
  assert.equal(previewIdFromHost(domain, `${previewId}.Preview.example.com:443`), previewId);

  for (const host of [
    undefined,
    "preview.example.com",
    "api.preview.example.com",
    `${previewId}.example.com`,
    `${previewId}.preview.example.com.evil.example`,
    `a.${previewId}.preview.example.com`
  ]) {
    assert.equal(previewIdFromHost(domain, host), null);
  }

  assert.throws(() => parsePreviewDomain("ftp://x"), /http or https/);
});
