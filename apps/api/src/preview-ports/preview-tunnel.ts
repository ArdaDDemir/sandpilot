import { Agent, type ClientRequestArgs } from "node:http";
import type { Duplex } from "node:stream";
import WebSocket, { createWebSocketStream } from "ws";
import { runnerAuthHeaders } from "../runner/client.js";

export type OpenPreviewTunnel = (input: {
  containerId: string;
  internalPort: number;
}) => Duplex;

/** Opens a byte stream to a port inside a workspace container. */
export const createRunnerPreviewTunnel =
  (runnerUrl: string, runnerToken?: string): OpenPreviewTunnel =>
  ({ containerId, internalPort }) => {
    const query = new URLSearchParams({
      containerId,
      internalPort: String(internalPort)
    });
    const socket = new WebSocket(
      `${runnerUrl.replace(/^http/, "ws").replace(/\/+$/, "")}/rpc/workspaces/preview/tunnel?${query}`,
      { headers: runnerAuthHeaders(runnerToken), perMessageDeflate: false }
    );

    return createWebSocketStream(socket);
  };

/** Adds the net.Socket methods that http.Agent calls on a connection. */
const asAgentSocket = (stream: Duplex) => {
  let timer: NodeJS.Timeout | undefined;
  const socket = Object.assign(stream, {
    ref: () => socket,
    setKeepAlive: () => socket,
    setNoDelay: () => socket,
    setTimeout(milliseconds: number) {
      clearTimeout(timer);
      socket.timeout = milliseconds;

      if (milliseconds > 0) {
        timer = setTimeout(() => {
          // Lets the agent start the timer again when a busy connection becomes idle.
          socket.timeout = 0;
          stream.emit("timeout");
        }, milliseconds);
        timer.unref();
      }

      return socket;
    },
    timeout: 0,
    unref: () => socket
  }) as Duplex & { timeout: number };

  stream.once("close", () => clearTimeout(timer));

  return socket;
};

/** Reuses tunnels, because opening one starts a process in the container. */
export class PreviewAgent extends Agent {
  constructor(private readonly openTunnel: OpenPreviewTunnel) {
    super({ keepAlive: true, maxFreeSockets: 4, maxSockets: 24, timeout: 20_000 });
  }

  // The host is the container id, so connections are pooled per container and port.
  override createConnection(options: ClientRequestArgs) {
    return asAgentSocket(
      this.openTunnel({
        containerId: String(options.host),
        internalPort: Number(options.port)
      })
    );
  }
}
