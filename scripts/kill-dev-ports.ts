import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const parseEnvFile = () => {
  if (!existsSync(".env")) {
    return {};
  }

  const env: Record<string, string> = {};

  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separator = trimmed.indexOf("=");

    if (separator !== -1) {
      env[trimmed.slice(0, separator).trim()] = trimmed
        .slice(separator + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
    }
  }

  return env;
};

const parsePort = (value: string | undefined, fallback: number) => {
  const port = Number.parseInt(value ?? `${fallback}`, 10);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : fallback;
};

const findWindowsPids = (port: number) => {
  const output = spawnSync("netstat", ["-ano", "-p", "tcp"], {
    encoding: "utf8"
  }).stdout;

  return Array.from(
    new Set(
      output
        .split(/\r?\n/)
        .filter((line) => new RegExp(`^\\s*TCP\\s+\\S+:${port}\\s.*LISTENING`).test(line))
        .map((line) => Number.parseInt(line.trim().split(/\s+/).at(-1) ?? "", 10))
        .filter(Number.isInteger)
    )
  );
};

const findUnixPids = (port: number) => {
  const result = spawnSync("lsof", ["-t", `-iTCP:${port}`, "-sTCP:LISTEN"], {
    encoding: "utf8"
  });

  return result.stdout
    .split(/\r?\n/)
    .map((line) => Number.parseInt(line.trim(), 10))
    .filter(Number.isInteger);
};

const main = () => {
  const confirmed = process.argv.includes("--yes");

  if (!confirmed) {
    console.error("Refusing to kill processes without --yes.");
    console.error("Run: pnpm dev:kill-ports -- --yes");
    process.exit(1);
  }

  const env = {
    API_PORT: "4000",
    RUNNER_PORT: "4001",
    ...parseEnvFile(),
    ...process.env
  };
  const ports = [
    parsePort(env.WEB_PORT, 3000),
    parsePort(env.API_PORT, 4000),
    parsePort(env.RUNNER_PORT, 4001)
  ];
  const isWindows = process.platform === "win32";
  const targets = ports.flatMap((port) =>
    (isWindows ? findWindowsPids(port) : findUnixPids(port)).map((pid) => ({
      pid,
      port
    }))
  );

  if (targets.length === 0) {
    console.log("No Sandpilot dev ports are occupied.");
    return;
  }

  console.log("Processes occupying Sandpilot dev ports:");

  for (const target of targets) {
    console.log(`- port ${target.port}: PID ${target.pid}`);
  }

  for (const target of targets) {
    try {
      process.kill(target.pid, "SIGKILL");
      console.log(`Killed PID ${target.pid} on port ${target.port}.`);
    } catch (error) {
      console.error(
        `Failed to kill PID ${target.pid}: ${
          error instanceof Error ? error.message : "unknown error"
        }`
      );
    }
  }
};

main();
