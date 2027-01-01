import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import net, { type AddressInfo } from "node:net";
import { PassThrough, type Duplex } from "node:stream";
import { buffer } from "node:stream/consumers";
import { test } from "node:test";
import { relayScript } from "./relay-script.js";
import { createTunnel, maxPayloadBytes, tunnelFrame, windowBytes } from "./tunnel.js";

const freePort = async () => {
  const server = net.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
};

const startRelay = async (onConnection: (connection: Duplex) => void) => {
  const port = await freePort();
  const relay = spawn(
    process.execPath,
    ["-e", relayScript, String(port), String(windowBytes), String(maxPayloadBytes)],
    { stdio: ["pipe", "pipe", "inherit"] }
  );
  const tunnel = createTunnel({ input: relay.stdout, onConnection, output: relay.stdin });
  await tunnel.ready;

  return { port, relay, tunnel };
};

const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");

test("data arrives complete and in order on many connections at once", async () => {
  const { port, relay, tunnel } = await startRelay((connection) => {
    connection.pipe(connection);
  });

  await Promise.all(
    Array.from({ length: 20 }, async () => {
      // More than the window, so that both sides have to wait for each other.
      const data = randomBytes(windowBytes * 2 + 12_345);
      const client = net.connect({ allowHalfOpen: true, host: "127.0.0.1", port });
      const received = buffer(client);
      client.end(data);
      assert.equal(digest(await received), digest(data));
    })
  );

  tunnel.close();
  await once(relay, "exit");
});

test("many short connections get their own answer", async () => {
  const { port, relay, tunnel } = await startRelay((connection) => {
    connection.once("data", (data: Buffer) => connection.end(`answer to ${data}`));
  });

  for (let round = 0; round < 10; round += 1) {
    await Promise.all(
      Array.from({ length: 30 }, async (_, index) => {
        const client = net.connect(port, "127.0.0.1");
        client.write(`${round}-${index}`);
        assert.equal(String(await buffer(client)), `answer to ${round}-${index}`);
      })
    );
  }

  tunnel.close();
  await once(relay, "exit");
});

test("a sender waits while nobody reads", async () => {
  let written = 0;
  const { port, relay, tunnel } = await startRelay((connection) => {
    const send = () => {
      connection.write(Buffer.alloc(maxPayloadBytes), (error) => {
        if (!error) {
          written += maxPayloadBytes;
          send();
        }
      });
    };
    send();
  });
  const client = net.connect(port, "127.0.0.1");
  client.pause();
  client.on("error", () => undefined);

  await new Promise((resolve) => setTimeout(resolve, 500));
  const before = written;
  await new Promise((resolve) => setTimeout(resolve, 300));

  // Besides the window, the operating system buffers a few megabytes.
  assert.equal(written, before);
  assert.ok(before < 32 * 1024 * 1024);

  client.destroy();
  tunnel.close();
  await once(relay, "exit");
});

test("a broken client ends its connection, and a broken tunnel ends all of them", async () => {
  const connections: Duplex[] = [];
  const { port, relay, tunnel } = await startRelay((connection) => {
    connections.push(connection);
    connection.resume();
    connection.write("hello");
  });
  const first = net.connect(port, "127.0.0.1");
  const second = net.connect(port, "127.0.0.1");
  second.on("error", () => undefined);
  const secondClosed = new Promise((resolve) => second.once("close", resolve));
  await Promise.all([once(first, "data"), once(second, "data")]);

  const closed = Promise.race(connections.map((connection) => once(connection, "close")));
  first.resetAndDestroy();
  await closed;
  assert.equal(connections.filter(({ destroyed }) => destroyed).length, 1);

  relay.kill();
  await Promise.all([tunnel.closed, secondClosed]);
  assert.equal(connections.every(({ destroyed }) => destroyed), true);
});

test("a container that breaks the protocol loses its tunnel", async () => {
  const frame = (type: number, id: number, payload = Buffer.alloc(0), length = payload.length) => {
    const header = Buffer.alloc(9);
    header.writeUInt8(type, 0);
    header.writeUInt32BE(id, 1);
    header.writeUInt32BE(length, 5);
    return Buffer.concat([header, payload]);
  };
  const open = frame(tunnelFrame.open, 1);
  const full = frame(tunnelFrame.data, 1, Buffer.alloc(maxPayloadBytes));

  for (const frames of [
    [frame(99, 1)],
    [open, open],
    [open, frame(tunnelFrame.window, 1, Buffer.alloc(2))],
    [frame(tunnelFrame.data, 1, Buffer.alloc(0), maxPayloadBytes + 1)],
    // Nobody reads the connection, so the window is never extended.
    [open, ...Array.from({ length: windowBytes / maxPayloadBytes + 4 }, () => full)]
  ]) {
    const input = new PassThrough();
    const tunnel = createTunnel({
      input,
      onConnection: () => undefined,
      output: new PassThrough().resume()
    });
    input.write(Buffer.concat(frames));
    await tunnel.closed;
    await assert.rejects(tunnel.ready);
  }
});
