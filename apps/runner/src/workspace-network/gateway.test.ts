import assert from "node:assert/strict";
import { once } from "node:events";
import http, { type IncomingHttpHeaders } from "node:http";
import net, { type AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { after, test } from "node:test";
import { createWorkspaceGateway } from "./gateway.js";
import { createGrantStore, gitHubGrant, modelGrant } from "./grants.js";
import { parseAllowedHosts } from "./network-policy.js";

const apiKey = "real-key-0123456789";
const seen: Array<{ body: string; headers: IncomingHttpHeaders; url: string }> = [];
const closers: Array<() => void> = [];
after(() => closers.forEach((close) => close()));

const listen = async (server: net.Server) => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  closers.push(() => server.close());
  return (server.address() as AddressInfo).port;
};

const upstreamServer = http.createServer(async (request, response) => {
  const body = String(await buffer(request));
  seen.push({ body, headers: request.headers, url: request.url ?? "" });

  if (request.url?.includes("/old/name")) {
    response.writeHead(301, {
      location: `http://127.0.0.1:${upstreamPort}/new/name.git/info/refs?service=git-upload-pack`
    });
    response.end();
    return;
  }

  response.setHeader("content-type", "text/event-stream");
  response.write("first ");
  setTimeout(() => response.end("second"), 20);
});
const upstreamPort = await listen(upstreamServer);
closers.push(() => upstreamServer.closeAllConnections());
const origin = `http://127.0.0.1:${upstreamPort}`;

const createGateway = async (
  options: Partial<Parameters<typeof createWorkspaceGateway>[0]> = {}
) => {
  const grants = createGrantStore();
  const gateway = createWorkspaceGateway({
    allowedHostsFor: () => null,
    grants,
    isLimited: () => true,
    ...options
  });
  const port = await listen(net.createServer((socket) => gateway.accept(socket, "container_1")));

  return { grants, port, url: `http://127.0.0.1:${port}` };
};

const model = (containerId = "container_1") =>
  modelGrant({
    apiKey,
    containerId,
    upstream: { defaultHeader: "x-api-key", origin, pathPrefix: "/v1/" }
  });

/** Sends the request line as it is, which fetch would clean up first. */
const raw = async (port: number, head: string) => {
  const socket = net.connect(port, "127.0.0.1");
  socket.write(`${head}\r\nHost: gateway\r\nConnection: close\r\n\r\n`);
  return String(await buffer(socket));
};

test("the gateway adds the key and passes on the answer", async () => {
  const { grants, url } = await createGateway();
  const { path } = grants.add(model());
  const response = await fetch(`${url}${path}/v1/messages?beta=true&key=x`, {
    body: "prompt",
    headers: { authorization: "Bearer placeholder", cookie: "a=b", "x-custom": "kept" },
    method: "POST"
  });
  const request = seen.at(-1);

  assert.equal(await response.text(), "first second");
  assert.equal(request?.url, "/v1/messages?beta=true");
  assert.equal(request?.body, "prompt");
  assert.equal(request?.headers.authorization, `Bearer ${apiKey}`);
  assert.equal(request?.headers["x-api-key"], undefined);
  assert.equal(request?.headers.cookie, undefined);
  assert.equal(request?.headers["x-custom"], "kept");

  await (await fetch(`${url}${path}/v1/models`)).text();
  assert.equal(seen.at(-1)?.headers["x-api-key"], apiKey);
});

test("the key goes nowhere else, and not after the grant has ended", async () => {
  const { grants, port, url } = await createGateway();
  const grant = grants.add(model());
  const foreign = grants.add(model("container_2"));
  const before = seen.length;

  for (const path of [
    `${grant.path}/admin`,
    `${grant.path}/v1/../admin`,
    `${grant.path}/v1/%2e%2e/admin`,
    `${grant.path}/v1/..%2fadmin`,
    `${grant.path}@evil.example/v1/messages`,
    `${foreign.path}/v1/messages`,
    "/grant/unknown/v1/messages"
  ]) {
    assert.match(await raw(port, `GET ${path} HTTP/1.1`), /^HTTP\/1\.1 40[34] /, path);
  }

  grant.revoke();
  assert.equal((await fetch(`${url}${grant.path}/v1/messages`)).status, 403);
  assert.equal(seen.length, before);
});

test("Git reaches one repository, and pushes only when it may", async () => {
  const { grants, url } = await createGateway();
  const repository = { name: "name", owner: "old" };
  const input = { authHeader: "Authorization: Basic abc", containerId: "container_1", origin };
  const read = grants.add(gitHubGrant({ ...input, repository, write: false })).path;
  const write = grants.add(
    gitHubGrant({ ...input, repository: { name: "app", owner: "octo" }, write: true })
  ).path;
  const status = async (path: string, method = "GET") =>
    (await fetch(`${url}${path}`, { method, redirect: "manual" })).status;

  assert.equal(await status(`${write}/octo/app.git/info/refs?service=git-receive-pack`), 200);
  assert.equal(seen.at(-1)?.headers.authorization, "Basic abc");
  assert.equal(await status(`${write}/octo/app/git-receive-pack`, "POST"), 200);

  for (const path of [
    `${write}/octo/other.git/info/refs?service=git-upload-pack`,
    `${write}/octo/app.git/settings`,
    `${write}/octo/app/../other/info/refs?service=git-upload-pack`,
    `${read}/old/name.git/info/refs?service=git-receive-pack`
  ]) {
    assert.equal(await status(path), 404, path);
  }

  assert.equal(await status(`${read}/old/name.git/git-receive-pack`, "POST"), 404);

  // A renamed repository.
  const moved = await fetch(`${url}${read}/old/name.git/info/refs?service=git-upload-pack`, {
    redirect: "manual"
  });
  assert.equal(
    moved.headers.get("location"),
    `${read}/new/name.git/info/refs?service=git-upload-pack`
  );
  assert.equal(await status(`${read}/new/name.git/git-upload-pack`, "POST"), 200);
});

test("a limited workspace reaches allowed names on web ports only", async () => {
  const blocked: string[] = [];
  const { port } = await createGateway({
    allowedHostsFor: () => parseAllowedHosts("allowed.example inside.example"),
    onBlocked: (_containerId, host) => blocked.push(host),
    resolveHost: (host, callback) =>
      callback(null, [
        { address: host === "inside.example" ? "10.0.0.5" : "127.0.0.1", family: 4 }
      ])
  });

  for (const [target, message] of [
    ["other.example:443", /blocked other\.example.*under Network/s],
    ["140.82.121.4:443", /blocked 140\.82\.121\.4/],
    ["allowed.example:22", /blocked port 22/],
    ["inside.example:443", /private address/],
    ["allowed.example:443", /private address/]
  ] as const) {
    const answer = await raw(port, `CONNECT ${target} HTTP/1.1`);
    assert.match(answer, /^HTTP\/1\.1 403 /, target);
    assert.match(answer, message, target);
  }

  assert.match(await raw(port, "GET http://other.example/ HTTP/1.1"), /^HTTP\/1\.1 403 /);
  assert.match(await raw(port, "GET http://inside.example/ HTTP/1.1"), /^HTTP\/1\.1 403 /);
  assert.match(await raw(port, "GET /x HTTP/1.1"), /^HTTP\/1\.1 404 /);
  assert.deepEqual(blocked, ["other.example", "140.82.121.4", "other.example"]);
});

test("without a list, a limited container still cannot reach private addresses", async () => {
  const { port } = await createGateway();

  for (const target of ["127.0.0.1:443", "[::1]:443", "169.254.169.254:80", "localhost:443"]) {
    assert.match(await raw(port, `CONNECT ${target} HTTP/1.1`), /^HTTP\/1\.1 403 /, target);
  }

  for (const host of ["127.0.0.1", "[::1]", "[::ffff:169.254.169.254]", "[fd00::1]", "localhost"]) {
    assert.match(await raw(port, `GET http://${host}/ HTTP/1.1`), /^HTTP\/1\.1 403 /, host);
  }
});

test("a workspace with its own network cannot use the proxy", async () => {
  const { port } = await createGateway({ isLimited: () => false });

  assert.match(await raw(port, "CONNECT github.com:443 HTTP/1.1"), /^HTTP\/1\.1 403 /);
  assert.match(await raw(port, "GET http://github.com/ HTTP/1.1"), /^HTTP\/1\.1 403 /);
});
