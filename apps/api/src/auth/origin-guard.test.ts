import assert from "node:assert/strict";
import { test } from "node:test";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import WebSocket from "ws";
import { registerOriginGuard } from "./origin-guard.js";

const createServer = async (config = {
  corsOrigin: "http://localhost:3000",
  publicApiUrl: "http://localhost:4000"
}) => {
  const server = Fastify();
  await server.register(websocket);
  registerOriginGuard(server, config);
  server.get("/workspaces", async () => ({ ok: true }));
  server.post("/workspaces", async () => ({ ok: true }));
  server.get("/previews/:previewPortId/*", async () => ({ ok: true }));
  server.get("/terminal", { websocket: true }, (socket) => {
    socket.send("shell");
  });
  return server;
};

test("state-changing requests are limited to the dashboard origin", async () => {
  const server = await createServer();
  const post = async (origin?: string) =>
    (
      await server.inject({
        headers: origin ? { origin } : {},
        method: "POST",
        url: "/workspaces"
      })
    ).statusCode;

  assert.equal(await post("http://localhost:3000"), 200);
  assert.equal(await post("http://evil.example"), 403);
  assert.equal(await post("http://localhost:4000"), 403, "workspace preview origin");
  assert.equal(await post("null"), 403);
  assert.equal(await post(), 200, "non-browser clients send no Origin");

  await server.close();
});

test("workspace previews cannot read the rest of the API", async () => {
  const server = await createServer();
  const get = async (url: string, site: string) =>
    (await server.inject({ headers: { "sec-fetch-site": site }, url })).statusCode;

  assert.equal(await get("/workspaces", "same-origin"), 403);
  assert.equal(await get("/previews/preview_1/app.js", "same-origin"), 200);
  assert.equal(await get("/workspaces", "same-site"), 200);
  assert.equal(await get("/workspaces", "none"), 200);

  await server.close();
});

test("dashboard and API may share one origin behind a reverse proxy", async () => {
  const server = await createServer({
    corsOrigin: "https://sandpilot.example.com",
    publicApiUrl: "https://sandpilot.example.com/api"
  });
  const response = await server.inject({
    headers: { "sec-fetch-site": "same-origin" },
    url: "/workspaces"
  });

  assert.equal(response.statusCode, 200);

  await server.close();
});

test("WebSocket upgrades from another site are rejected", async () => {
  const server = await createServer();
  await server.listen({ host: "127.0.0.1", port: 0 });
  const address = server.server.address();
  assert.ok(address && typeof address === "object");

  const connect = (origin?: string) =>
    new Promise<string>((resolve) => {
      const socket = new WebSocket(`ws://127.0.0.1:${address.port}/terminal`, {
        headers: origin ? { origin } : {}
      });
      socket.on("message", (message) => {
        resolve(message.toString());
        socket.close();
      });
      socket.on("unexpected-response", (_request, response) => {
        resolve(`HTTP ${response.statusCode}`);
        socket.terminate();
      });
      socket.on("error", () => undefined);
    });

  assert.equal(await connect("http://evil.example"), "HTTP 403");
  assert.equal(await connect("http://localhost:3000"), "shell");
  assert.equal(await connect(), "shell");

  await server.close();
});
