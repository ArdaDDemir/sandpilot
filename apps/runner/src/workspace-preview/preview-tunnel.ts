import Docker from "dockerode";
import { Transform, pipeline, type Duplex, type TransformCallback } from "node:stream";

const frameHeaderBytes = 8;
const stdoutStream = 1;

/** Extracts stdout from a Docker exec stream, which mixes it with stderr. */
export class DockerStdout extends Transform {
  private forwarding = false;
  private header = Buffer.alloc(0);
  private remaining = 0;

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: TransformCallback
  ) {
    let data = chunk;

    while (data.length > 0) {
      if (this.remaining === 0) {
        const missing = frameHeaderBytes - this.header.length;
        this.header = Buffer.concat([this.header, data.subarray(0, missing)]);
        data = data.subarray(missing);

        if (this.header.length === frameHeaderBytes) {
          this.forwarding = this.header[0] === stdoutStream;
          this.remaining = this.header.readUInt32BE(4);
          this.header = Buffer.alloc(0);
        }

        continue;
      }

      const payload = data.subarray(0, this.remaining);
      this.remaining -= payload.length;
      data = data.subarray(payload.length);

      if (this.forwarding) {
        this.push(payload);
      }
    }

    callback();
  }
}

// Bash and cat use far less memory than a Node.js process for each connection.
export const tunnelScript = [
  'exec 3<>"/dev/tcp/localhost/$1" || exit 1',
  // Background commands read from /dev/null unless they get another descriptor.
  "exec 4<&0",
  "cat <&3 &",
  "cat <&4 >&3 &",
  "exec 3>&- 4<&-",
  // Either side closing ends the connection.
  "wait -n",
  "kill $(jobs -p) 2>/dev/null",
  "exit 0"
].join("\n");

export type OpenContainerPort = (
  client: Duplex,
  input: { containerId: string; internalPort: number }
) => Promise<void>;

/** Connects a client to a port that is only reachable inside the container. */
export const createContainerPortOpener =
  (docker = new Docker()): OpenContainerPort =>
  async (client, { containerId, internalPort }) => {
    const exec = await docker.getContainer(containerId).exec({
      AttachStderr: true,
      AttachStdin: true,
      AttachStdout: true,
      Cmd: ["bash", "-c", tunnelScript, "sandpilot-tunnel", String(internalPort)],
      Tty: false,
      User: "agent",
      WorkingDir: "/workspace"
    });
    const stream = await exec.start({ hijack: true, stdin: true, Tty: false });

    if (client.destroyed) {
      stream.end();
      stream.destroy();
      return;
    }

    pipeline(stream, new DockerStdout(), client, () => {
      client.destroy();
      stream.end();
      stream.destroy();
    });
    client.pipe(stream);
    client.once("close", () => {
      stream.end();
    });
  };
