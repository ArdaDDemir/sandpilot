import { spawn } from "node:child_process";
import { createRequire } from "node:module";

// Next.js has no environment variable for the bind host, and package scripts
// cannot expand variables the same way on Windows and Linux.
const command = process.argv[2] ?? "dev";
const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");
const args = [nextBin, command];

if (command !== "build") {
  args.push(
    "--hostname",
    process.env.WEB_HOST || "127.0.0.1",
    "--port",
    process.env.WEB_PORT || "3000"
  );
}

const child = spawn(process.execPath, args, { stdio: "inherit" });

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
