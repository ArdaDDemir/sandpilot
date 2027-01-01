import type Docker from "dockerode";
import type { Duplex } from "node:stream";
import { DockerStdout } from "../workspace-preview/preview-tunnel.js";
import { relayScript } from "./relay-script.js";
import { createTunnel, maxPayloadBytes, windowBytes, type Tunnel } from "./tunnel.js";

/** The address of the gateway inside every container. */
export const gatewayPort = 47_800;
export const gatewayUrl = `http://127.0.0.1:${gatewayPort}`;

const readyTimeoutMs = 10_000;

export const openContainerTunnel = async (
  docker: Docker,
  containerId: string,
  onConnection: (connection: Duplex) => void
): Promise<Tunnel> => {
  const exec = await docker.getContainer(containerId).exec({
    AttachStderr: true,
    AttachStdin: true,
    AttachStdout: true,
    Cmd: [
      "node",
      "-e",
      relayScript,
      String(gatewayPort),
      String(windowBytes),
      String(maxPayloadBytes)
    ],
    // Options from the image could load other code into the relay.
    Env: ["NODE_OPTIONS="],
    Tty: false,
    // The agent user can neither stop nor inspect a process of another user.
    User: "nobody",
    WorkingDir: "/"
  });
  const stream = await exec.start({ hijack: true, stdin: true, Tty: false });
  const output = new DockerStdout();
  stream.pipe(output);
  stream.on("close", () => output.destroy());

  const tunnel = createTunnel({ input: output, onConnection, output: stream });
  const timer = setTimeout(() => tunnel.close(), readyTimeoutMs);

  try {
    await tunnel.ready;
  } catch {
    throw new Error(
      `The connection into the workspace could not be opened. The workspace image needs Node.js, and port ${gatewayPort} must be free in the workspace.`
    );
  } finally {
    clearTimeout(timer);
  }

  return tunnel;
};
