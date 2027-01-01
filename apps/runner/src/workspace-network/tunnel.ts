import { Duplex, type Readable, type Writable } from "node:stream";

/** Both ends of the tunnel use these numbers. See relay-script.ts for the other one. */
export const tunnelFrame = {
  data: 2,
  end: 3,
  open: 1,
  ready: 6,
  reset: 4,
  window: 5
} as const;

const headerBytes = 9;
const maxConnections = 256;
export const maxPayloadBytes = 65_536;
/** How much one side may send on a connection before the other side has read it. */
export const windowBytes = 1_048_576;

const createDeferred = () => {
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });

  return { promise, reject, resolve };
};

type SendFrame = (type: number, id: number, payload?: Buffer) => void;

const windowPayload = (bytes: number) => {
  const payload = Buffer.alloc(4);
  payload.writeUInt32BE(bytes);
  return payload;
};

/** One connection that a program in the container opened. */
class TunnelConnection extends Duplex {
  private pendingWrite: { callback: (error?: Error | null) => void; chunk: Buffer } | null =
    null;
  private receiveWindow = windowBytes;
  private remoteEnded = false;
  private sendWindow = windowBytes;
  private unacknowledged = 0;

  constructor(
    private readonly id: number,
    private readonly send: SendFrame,
    private readonly onClosed: () => void
  ) {
    super();
  }

  override _read() {
    if (this.unacknowledged > 0) {
      const bytes = this.unacknowledged;
      this.unacknowledged = 0;
      this.acknowledge(bytes);
    }
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void
  ) {
    this.pendingWrite = { callback, chunk };
    this.flush();
  }

  override _final(callback: (error?: Error | null) => void) {
    this.send(tunnelFrame.end, this.id);
    callback();
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void) {
    if (!this.remoteEnded || !this.writableFinished) {
      this.send(tunnelFrame.reset, this.id);
    }

    this.pendingWrite = null;
    this.onClosed();
    callback(error);
  }

  /** Returns false when the other side sent more than it was allowed to. */
  receive(payload: Buffer) {
    this.receiveWindow -= payload.length;

    // The relay stops reading after the chunk that used up its window.
    if (this.receiveWindow < -maxPayloadBytes) {
      return false;
    }

    if (this.push(payload)) {
      this.acknowledge(payload.length);
    } else {
      this.unacknowledged += payload.length;
    }

    return true;
  }

  receiveEnd() {
    if (!this.remoteEnded) {
      this.remoteEnded = true;
      this.push(null);
    }
  }

  extendWindow(bytes: number) {
    this.sendWindow += bytes;
    this.flush();
  }

  private acknowledge(bytes: number) {
    this.receiveWindow += bytes;
    this.send(tunnelFrame.window, this.id, windowPayload(bytes));
  }

  private flush() {
    while (this.pendingWrite && this.sendWindow > 0) {
      const { callback, chunk } = this.pendingWrite;
      const part = chunk.subarray(0, Math.min(this.sendWindow, maxPayloadBytes));

      this.sendWindow -= part.length;
      this.send(tunnelFrame.data, this.id, part);

      if (part.length === chunk.length) {
        this.pendingWrite = null;
        callback();
      } else {
        this.pendingWrite.chunk = chunk.subarray(part.length);
      }
    }
  }
}

export type Tunnel = {
  close(): void;
  /** Resolves when the tunnel has ended, for whatever reason. */
  closed: Promise<void>;
  /** Resolves when programs in the container can connect. */
  ready: Promise<void>;
};

/**
 * Carries the connections of a container over the input and output of one process. It
 * copies plain buffers only: HTTP/2 over such a stream sent freed memory in our tests.
 */
export const createTunnel = ({
  input,
  onConnection,
  output
}: {
  input: Readable;
  onConnection: (connection: Duplex) => void;
  output: Writable;
}): Tunnel => {
  const connections = new Map<number, TunnelConnection>();
  const ready = createDeferred();
  const closed = createDeferred();
  let isClosed = false;
  let received: Buffer = Buffer.alloc(0);

  // Nobody has to wait for it.
  ready.promise.catch(() => undefined);

  const send: SendFrame = (type, id, payload = Buffer.alloc(0)) => {
    if (isClosed || !output.writable) {
      return;
    }

    const header = Buffer.alloc(headerBytes);
    header.writeUInt8(type, 0);
    header.writeUInt32BE(id, 1);
    header.writeUInt32BE(payload.length, 5);
    output.write(Buffer.concat([header, payload]));
  };

  const close = () => {
    if (isClosed) {
      return;
    }

    isClosed = true;
    input.destroy();
    output.end();
    output.destroy();

    for (const connection of [...connections.values()]) {
      connection.destroy();
    }

    ready.reject(new Error("The workspace connection closed"));
    closed.resolve();
  };

  const open = (id: number) => {
    if (connections.size >= maxConnections) {
      send(tunnelFrame.reset, id);
      return;
    }

    const connection = new TunnelConnection(id, send, () => connections.delete(id));
    // Without a listener, an aborted download would end the runner.
    connection.on("error", () => undefined);
    connections.set(id, connection);
    onConnection(connection);
  };

  /** Returns false for anything that the relay never sends. */
  const handle = (type: number, id: number, payload: Buffer) => {
    const connection = connections.get(id);

    switch (type) {
      case tunnelFrame.ready:
        ready.resolve();
        return true;
      case tunnelFrame.open:
        if (connection) {
          return false;
        }
        open(id);
        return true;
      case tunnelFrame.data:
        // Frames for a connection that was closed here can still be on their way.
        return connection ? connection.receive(payload) : true;
      case tunnelFrame.end:
        connection?.receiveEnd();
        return true;
      case tunnelFrame.reset:
        connection?.destroy();
        return true;
      case tunnelFrame.window:
        if (payload.length !== 4) {
          return false;
        }
        connection?.extendWindow(payload.readUInt32BE());
        return true;
      default:
        return false;
    }
  };

  input.on("data", (chunk: Buffer) => {
    received = received.length > 0 ? Buffer.concat([received, chunk]) : chunk;

    while (!isClosed && received.length >= headerBytes) {
      const length = received.readUInt32BE(5);

      if (length > maxPayloadBytes) {
        close();
        return;
      }

      if (received.length < headerBytes + length) {
        return;
      }

      const type = received.readUInt8(0);
      const id = received.readUInt32BE(1);
      const payload = received.subarray(headerBytes, headerBytes + length);
      received = received.subarray(headerBytes + length);

      if (!handle(type, id, payload)) {
        close();
      }
    }
  });
  input.on("end", close);
  input.on("close", close);
  input.on("error", close);
  output.on("close", close);
  output.on("error", close);

  return { close, closed: closed.promise, ready: ready.promise };
};
