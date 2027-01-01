import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { DockerStdout, tunnelScript } from "./preview-tunnel.js";

const frame = (stream: number, text: string) => {
  const header = Buffer.alloc(8);
  header[0] = stream;
  header.writeUInt32BE(Buffer.byteLength(text), 4);
  return Buffer.concat([header, Buffer.from(text)]);
};

test("stdout is extracted whatever the chunk boundaries are", async () => {
  const input = Buffer.concat([frame(1, "hello "), frame(2, "noise"), frame(1, ""), frame(1, "world")]);

  for (let size = 1; size <= input.length; size += 1) {
    const stdout = new DockerStdout();

    for (let index = 0; index < input.length; index += size) {
      stdout.write(input.subarray(index, index + size));
    }

    stdout.end();
    const chunks: Buffer[] = [];

    for await (const chunk of stdout) {
      chunks.push(chunk as Buffer);
    }

    assert.equal(Buffer.concat(chunks).toString(), "hello world");
  }
});

test(
  "the container script connects to a port and ends with either side",
  { skip: process.platform === "win32", timeout: 10_000 },
  async () => {
    const server = createServer((_request, response) => response.end("from the app"));
    await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
    const { port } = server.address() as AddressInfo;
    const start = (target: number) =>
      spawn("bash", ["-c", tunnelScript, "sandpilot-tunnel", String(target)], {
        stdio: ["pipe", "pipe", "ignore"]
      });
    const exitCode = (child: ReturnType<typeof start>) =>
      new Promise((resolve) => child.once("close", resolve));

    const answered = start(port);
    let output = "";
    answered.stdout.on("data", (chunk) => (output += chunk));
    answered.stdin.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    assert.equal(await exitCode(answered), 0);
    assert.match(output, /from the app$/);

    const abandoned = start(port);
    abandoned.stdin.end();
    assert.equal(await exitCode(abandoned), 0);

    server.close();
    await new Promise((resolve) => server.once("close", resolve));
    assert.equal(await exitCode(start(port)), 1);
  }
);
