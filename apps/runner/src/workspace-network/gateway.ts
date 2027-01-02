import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http, {
  type IncomingHttpHeaders,
  type IncomingMessage,
  type RequestOptions,
  type ServerResponse
} from "node:http";
import https from "node:https";
import net, { isIP, type LookupFunction } from "node:net";
import type { Duplex } from "node:stream";
import { credentialHeaderNames, grantPathPrefix, type GrantStore } from "./grants.js";
import { isPublicAddress, type AllowedHosts } from "./network-policy.js";

type ResolveHost = (
  host: string,
  callback: (error: Error | null, addresses: LookupAddress[]) => void
) => void;

type GatewayOptions = {
  /** Null when the container may connect to every public host. */
  allowedHostsFor: (containerId: string) => AllowedHosts | null;
  grants: GrantStore;
  /** Other containers have their own network and get only what they were granted. */
  isLimited: (containerId: string) => boolean;
  isPublic?: (address: string) => boolean;
  onBlocked?: (containerId: string, host: string) => void;
  resolveHost?: ResolveHost;
};

export type WorkspaceGateway = {
  accept(connection: Duplex, containerId: string): void;
};

const connectTimeoutMs = 15_000;
const webPorts = new Set([80, 443]);

const connectionHeaders = [
  "connection",
  "expect",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade"
];

const withoutHeaders = (headers: IncomingHttpHeaders, names: string[]) =>
  Object.fromEntries(
    Object.entries(headers).filter(
      ([name, value]) => value !== undefined && !names.includes(name)
    )
  );

class BlockedAddressError extends Error {}

const blockedMessage = (host: string) =>
  `Sandpilot blocked ${host}. The user can allow it under Network in the workspace.`;

const privateMessage = (host: string) =>
  `Sandpilot blocked ${host}, because it leads to a private address.`;

const resolveAll: ResolveHost = (host, callback) => {
  dnsLookup(host, { all: true }, callback);
};

const send = (response: ServerResponse, status: number, message: string) => {
  if (response.headersSent) {
    response.destroy();
    return;
  }

  response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  response.end(`${message}\n`);
};

/**
 * Serves the connections that containers open through their tunnel. Requests for a grant
 * get a secret that the container never sees. Everything else is a proxy request.
 */
export const createWorkspaceGateway = ({
  allowedHostsFor,
  grants,
  isLimited,
  isPublic = isPublicAddress,
  onBlocked,
  resolveHost = resolveAll
}: GatewayOptions): WorkspaceGateway => {
  const containers = new WeakMap<object, string>();

  const publicLookup: LookupFunction = (host, options, callback) => {
    resolveHost(host, (error, addresses) => {
      if (error) {
        callback(error, "", 0);
        return;
      }

      const allowed = addresses.filter(({ address }) => isPublic(address));
      const [first] = allowed;

      if (!first) {
        callback(new BlockedAddressError(privateMessage(host)), "", 0);
      } else if (options.all) {
        callback(null, allowed);
      } else {
        callback(null, first.address, first.family);
      }
    });
  };

  /** URL keeps the brackets of an IPv6 address, which hide it from `isIP`. */
  const hostOf = (url: URL | null) => url?.hostname.replace(/^\[|\]$/g, "") ?? "";

  /** Returns why the container may not connect, or null. */
  const refusalFor = (containerId: string | undefined, host: string, port: number) => {
    if (!containerId || !isLimited(containerId)) {
      return "This workspace has its own network and does not use this proxy.";
    }

    const allowedHosts = allowedHostsFor(containerId);

    if (allowedHosts && !allowedHosts.includes(host)) {
      onBlocked?.(containerId, host);
      return blockedMessage(host);
    }

    if (!webPorts.has(port)) {
      return `Sandpilot blocked port ${port}. Workspaces can use ports 80 and 443.`;
    }

    // Names are checked when they are looked up.
    return isIP(host) && !isPublic(host) ? privateMessage(host) : null;
  };

  const forward = (
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    options: RequestOptions,
    redirect?: (location: string) => string | null
  ) => {
    const client = url.protocol === "https:" ? https : http;
    const upstream = client.request(url, { ...options, method: request.method });
    const connectTimer = setTimeout(
      () => upstream.destroy(new Error("The connection timed out")),
      connectTimeoutMs
    );

    upstream.on("socket", (socket) => {
      const connected = () => clearTimeout(connectTimer);

      if (socket.connecting) {
        socket.once("connect", connected);
      } else {
        connected();
      }
    });
    upstream.on("response", (answer) => {
      const headers = withoutHeaders(answer.headers, connectionHeaders);
      const location = answer.headers.location;
      const rewritten = location ? redirect?.(location) : null;

      response.writeHead(
        answer.statusCode ?? 502,
        rewritten ? { ...headers, location: rewritten } : headers
      );
      // Streams answers of a model line by line.
      response.flushHeaders();
      answer.pipe(response);
      answer.on("error", () => response.destroy());
      answer.on("aborted", () => response.destroy());
    });
    upstream.on("error", (error) => {
      clearTimeout(connectTimer);
      send(
        response,
        error instanceof BlockedAddressError ? 403 : 502,
        error instanceof BlockedAddressError
          ? error.message
          : `${url.hostname} could not be reached.`
      );
    });
    response.on("close", () => upstream.destroy());
    request.on("error", () => upstream.destroy());
    request.pipe(upstream);
  };

  const serveGrant = (request: IncomingMessage, response: ServerResponse) => {
    const [, token = "", path = ""] =
      /^\/grant\/([\w-]+)(\/[^#]*)$/.exec(request.url ?? "") ?? [];
    const grant = grants.find(token, containers.get(request.socket) ?? "");

    if (!grant) {
      send(response, 403, "This Sandpilot access has ended.");
      return;
    }

    const url = URL.parse(`${grant.origin}${path}`);

    // An encoded slash can mean something else to the service than it does here.
    if (
      !url ||
      url.origin !== new URL(grant.origin).origin ||
      /%2f|%5c/i.test(url.pathname) ||
      !grant.allows(request.method ?? "", url)
    ) {
      send(response, 404, "Sandpilot does not pass on this request.");
      return;
    }

    url.searchParams.delete("key");

    forward(
      request,
      response,
      url,
      {
        headers: {
          ...withoutHeaders(request.headers, [...connectionHeaders, ...credentialHeaderNames]),
          ...grant.credentialHeaders(request.headers)
        }
      },
      (location) => {
        const target = grant.redirect?.(location);

        return target ? `${grantPathPrefix}${token}${target}` : null;
      }
    );
  };

  const server = http.createServer((request, response) => {
    if (request.url?.startsWith(grantPathPrefix)) {
      serveGrant(request, response);
      return;
    }

    const url = URL.parse(request.url ?? "");

    if (url?.protocol !== "http:") {
      send(response, 404, "Not found.");
      return;
    }

    const refusal = refusalFor(
      containers.get(request.socket),
      hostOf(url),
      Number(url.port || 80)
    );

    if (refusal) {
      send(response, 403, refusal);
      return;
    }

    forward(request, response, url, {
      headers: withoutHeaders(request.headers, connectionHeaders),
      lookup: publicLookup
    });
  });

  server.on("connect", (request: IncomingMessage, client: Duplex, head: Buffer) => {
    const target = URL.parse(`http://${request.url ?? ""}`);
    const host = hostOf(target);
    // URL drops the port that is the default for its scheme.
    const port = Number(target?.port || 80);
    const refuse = (status: string, message: string) => {
      client.end(
        `HTTP/1.1 ${status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(message) + 1}\r\nConnection: close\r\n\r\n${message}\n`
      );
    };
    const refusal = host
      ? refusalFor(containers.get(client), host, port)
      : "The address is not valid.";

    client.on("error", () => client.destroy());

    if (refusal) {
      refuse("403 Forbidden", refusal);
      return;
    }

    let connected = false;
    const upstream = net.connect({ host, lookup: publicLookup, port });
    upstream.setTimeout(connectTimeoutMs, () => {
      if (!connected) {
        upstream.destroy(new Error("The connection timed out"));
      }
    });
    upstream.on("connect", () => {
      connected = true;
      client.write("HTTP/1.1 200 Connection established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", (error) => {
      if (connected) {
        client.destroy();
      } else if (error instanceof BlockedAddressError) {
        refuse("403 Forbidden", error.message);
      } else {
        refuse("502 Bad Gateway", `${host} could not be reached.`);
      }
    });
    upstream.on("close", () => {
      if (connected) {
        client.end();
      }
    });
    client.on("close", () => upstream.destroy());
  });

  server.on("clientError", (_error, connection) => connection.destroy());

  return {
    accept(connection, containerId) {
      containers.set(connection, containerId);
      // Node.js accepts any duplex stream here.
      server.emit("connection", connection);
    }
  };
};
