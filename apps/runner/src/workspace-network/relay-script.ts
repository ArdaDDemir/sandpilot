/**
 * Runs in the container with `node -e <script> <port> <window> <payload>`. It accepts
 * connections on the loopback address and passes them on through its input and output.
 * Frames are a type (1 byte), a connection (4), a length (4) and the payload.
 */
export const relayScript = `
const net = require("node:net");
const [port, windowBytes, maxPayloadBytes] = process.argv.slice(1).map(Number);
const connections = new Map();
let nextId = 1;
let received = Buffer.alloc(0);

const send = (type, id, payload = Buffer.alloc(0)) => {
  const header = Buffer.alloc(9);
  header.writeUInt8(type, 0);
  header.writeUInt32BE(id, 1);
  header.writeUInt32BE(payload.length, 5);
  process.stdout.write(Buffer.concat([header, payload]));
};

const handle = (type, id, payload) => {
  const connection = connections.get(id);
  if (!connection) return;
  const { socket } = connection;

  if (type === 2) {
    socket.write(payload, () => {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32BE(payload.length);
      send(5, id, bytes);
    });
  } else if (type === 3) {
    connection.remoteEnded = true;
    socket.end();
  } else if (type === 4) {
    connections.delete(id);
    socket.destroy();
  } else if (type === 5) {
    connection.window += payload.readUInt32BE();
    if (connection.window > 0) socket.resume();
  }
};

const server = net.createServer({ allowHalfOpen: true, noDelay: true }, (socket) => {
  const id = nextId;
  nextId = (nextId % 0xffffffff) + 1;
  const connection = { localEnded: false, remoteEnded: false, socket, window: windowBytes };
  connections.set(id, connection);
  send(1, id);

  socket.on("data", (chunk) => {
    for (let start = 0; start < chunk.length; start += maxPayloadBytes) {
      send(2, id, chunk.subarray(start, start + maxPayloadBytes));
    }
    connection.window -= chunk.length;
    if (connection.window <= 0) socket.pause();
  });
  socket.on("end", () => {
    connection.localEnded = true;
    send(3, id);
  });
  socket.on("error", () => {});
  socket.on("close", () => {
    if (connections.delete(id) && !(connection.localEnded && connection.remoteEnded)) {
      send(4, id);
    }
  });
});

process.stdin.on("data", (chunk) => {
  received = received.length > 0 ? Buffer.concat([received, chunk]) : chunk;
  while (received.length >= 9) {
    const length = received.readUInt32BE(5);
    if (received.length < 9 + length) return;
    const frame = received;
    received = received.subarray(9 + length);
    handle(frame.readUInt8(0), frame.readUInt32BE(1), frame.subarray(9, 9 + length));
  }
});
process.stdin.on("end", () => process.exit(0));
process.stdin.on("error", () => process.exit(0));
process.stdout.on("error", () => process.exit(0));
server.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => send(6, 0));
`;
