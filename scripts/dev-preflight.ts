import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import { pathToFileURL } from "node:url";

type CheckLevel = "ok" | "warning" | "error";

export type CheckResult = {
  details: string;
  fix?: string;
  level: CheckLevel;
  name: string;
};

export type PortOwner = {
  pid: number;
  processName?: string | null;
};

const defaultEnv = {
  API_PORT: "4000",
  RUNNER_PORT: "4001",
  RUNNER_URL: "http://localhost:4001",
  NEXT_PUBLIC_API_URL: "http://localhost:4000"
};

const isWindows = process.platform === "win32";

const parseEnvFile = (path = ".env") => {
  if (!existsSync(path)) {
    return {};
  }

  const env: Record<string, string> = {};

  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separator = trimmed.indexOf("=");

    if (separator === -1) {
      continue;
    }

    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim().replace(/^["']|["']$/g, "");

    env[key] = value;
  }

  return env;
};

const portFromUrl = (value: string, fallbackPort: number) => {
  try {
    const url = new URL(value);
    return Number.parseInt(url.port || `${fallbackPort}`, 10);
  } catch {
    return Number.NaN;
  }
};

const parsePort = (value: string | undefined, fallback: number) => {
  const port = Number.parseInt(value ?? `${fallback}`, 10);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : fallback;
};

export const formatPortOwner = (owner: PortOwner | null) => {
  if (!owner) {
    return "owner process not detected";
  }

  return owner.processName ? `PID ${owner.pid} (${owner.processName})` : `PID ${owner.pid}`;
};

export const formatPortRemediation = (
  port: number,
  platform: NodeJS.Platform | string = process.platform,
  pid: number | "<PID>" = "<PID>"
) => {
  if (platform === "win32") {
    return [
      `Get-NetTCPConnection -LocalPort ${port} | Select-Object LocalAddress,LocalPort,State,OwningProcess`,
      `Stop-Process -Id ${pid} -Force`
    ].join("\n");
  }

  return [`lsof -i :${port}`, `kill -9 ${pid}`].join("\n");
};

export const validateDevConfig = (
  env: Record<string, string | undefined>
): CheckResult[] => {
  const apiPort = parsePort(env.API_PORT, 4000);
  const runnerPort = parsePort(env.RUNNER_PORT, 4001);
  const runnerHost = env.RUNNER_HOST ?? "127.0.0.1";
  const runnerUrl = env.RUNNER_URL ?? defaultEnv.RUNNER_URL;
  const publicApiUrl = env.NEXT_PUBLIC_API_URL ?? defaultEnv.NEXT_PUBLIC_API_URL;
  const results: CheckResult[] = [];

  if (!env.DATABASE_URL) {
    results.push({
      details: "DATABASE_URL is missing.",
      fix: "Copy .env.example to .env and keep DATABASE_URL set.",
      level: "error",
      name: "DATABASE_URL"
    });
  }

  if (!env.AUTH_SECRET) {
    results.push({
      details: "AUTH_SECRET is missing.",
      fix: "Set AUTH_SECRET in .env.",
      level: "error",
      name: "AUTH_SECRET"
    });
  }

  if (portFromUrl(runnerUrl, runnerPort) !== runnerPort) {
    results.push({
      details: `RUNNER_URL (${runnerUrl}) does not match RUNNER_PORT (${runnerPort}).`,
      fix: `Set RUNNER_URL=http://localhost:${runnerPort}.`,
      level: "error",
      name: "RUNNER_URL"
    });
  }

  if (portFromUrl(publicApiUrl, apiPort) !== apiPort) {
    results.push({
      details: `NEXT_PUBLIC_API_URL (${publicApiUrl}) does not match API_PORT (${apiPort}).`,
      fix: `Set NEXT_PUBLIC_API_URL=http://localhost:${apiPort}.`,
      level: "error",
      name: "NEXT_PUBLIC_API_URL"
    });
  }

  if (runnerHost === "0.0.0.0" || runnerHost === "::") {
    results.push({
      details: `RUNNER_HOST (${runnerHost}) binds the runner on public interfaces.`,
      fix: "Use RUNNER_HOST=127.0.0.1 for single-host installs, or a private interface for split API/runner deployments.",
      level: "warning",
      name: "RUNNER_HOST"
    });
  }

  return results;
};

export const createPortCheckResult = (
  name: string,
  port: number,
  available: boolean,
  owner: PortOwner | null,
  platform: NodeJS.Platform | string = process.platform
): CheckResult => {
  if (available) {
    return {
      details: `Port ${port} is available.`,
      level: "ok",
      name: `${name} port`
    };
  }

  return {
    details: `Port ${port} is occupied by ${formatPortOwner(owner)}.`,
    fix: formatPortRemediation(port, platform, owner?.pid ?? "<PID>"),
    level: "error",
    name: `${name} port`
  };
};

type ServiceReachabilityOptions = {
  missingLevel: CheckLevel;
  name: string;
  unavailableLevel: CheckLevel;
  url?: string;
};

const endpointFromUrl = (value: string) => {
  const url = new URL(value);
  const fallbackPort =
    url.protocol === "postgresql:" || url.protocol === "postgres:" ? 5432 : 6379;
  const port = Number.parseInt(url.port || `${fallbackPort}`, 10);

  if (!url.hostname || !Number.isInteger(port)) {
    throw new Error("URL is missing a host or port");
  }

  return {
    host: url.hostname,
    port
  };
};

const canConnectToEndpoint = async (host: string, port: number, timeoutMs = 1000) => {
  return new Promise<boolean>((resolve) => {
    const socket = net.connect({ host, port });
    const finish = (available: boolean) => {
      socket.destroy();
      resolve(available);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });
};

export const createServiceReachabilityResult = (
  options: ServiceReachabilityOptions,
  reachable: boolean | null
): CheckResult => {
  if (!options.url) {
    return {
      details: `${options.name} URL is missing.`,
      fix: `Set ${options.name === "Database" ? "DATABASE_URL" : "REDIS_URL"} in .env.`,
      level: options.missingLevel,
      name: options.name
    };
  }

  if (reachable === null) {
    return {
      details: `${options.name} URL could not be parsed.`,
      fix: `Check ${options.name === "Database" ? "DATABASE_URL" : "REDIS_URL"} in .env.`,
      level: options.unavailableLevel,
      name: options.name
    };
  }

  if (reachable) {
    return {
      details: `${options.name} endpoint is reachable.`,
      level: "ok",
      name: options.name
    };
  }

  return {
    details: `${options.name} endpoint is not reachable at ${options.url}.`,
    fix:
      options.name === "Database"
        ? "Start Postgres with: docker compose -f infra/docker-compose.yml up -d postgres"
        : "Start Redis with: docker compose -f infra/docker-compose.yml up -d redis",
    level: options.unavailableLevel,
    name: options.name
  };
};

const checkServiceReachability = async (
  options: ServiceReachabilityOptions
): Promise<CheckResult> => {
  if (!options.url) {
    return createServiceReachabilityResult(options, false);
  }

  try {
    const endpoint = endpointFromUrl(options.url);
    const reachable = await canConnectToEndpoint(endpoint.host, endpoint.port);
    return createServiceReachabilityResult(options, reachable);
  } catch {
    return createServiceReachabilityResult(options, null);
  }
};

const commandExists = (command: string, args: string[]) => {
  const result = spawnSync(command, args, {
    shell: isWindows,
    stdio: "ignore"
  });

  return result.status === 0;
};

const findWindowsPortOwner = (port: number): PortOwner | null => {
  const output = execFileSync("netstat", ["-ano", "-p", "tcp"], {
    encoding: "utf8"
  });
  const line = output
    .split(/\r?\n/)
    .find((item) => item.includes(`:${port}`) && item.includes("LISTENING"));
  const pid = Number.parseInt(line?.trim().split(/\s+/).at(-1) ?? "", 10);

  if (!Number.isInteger(pid)) {
    return null;
  }

  let processName: string | null = null;

  try {
    processName = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `Get-Process -Id ${pid} | Select-Object -ExpandProperty ProcessName`
      ],
      {
        encoding: "utf8"
      }
    ).trim();
  } catch {
    processName = null;
  }

  return {
    pid,
    processName
  };
};

const findUnixPortOwner = (port: number): PortOwner | null => {
  const result = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"], {
    encoding: "utf8"
  });

  if (result.status !== 0) {
    return null;
  }

  const [, line] = result.stdout.trim().split(/\r?\n/);
  const [processName, pidValue] = line?.trim().split(/\s+/) ?? [];
  const pid = Number.parseInt(pidValue ?? "", 10);

  return Number.isInteger(pid)
    ? {
        pid,
        processName
      }
    : null;
};

const findPortOwner = (port: number): PortOwner | null => {
  try {
    return isWindows ? findWindowsPortOwner(port) : findUnixPortOwner(port);
  } catch {
    return null;
  }
};

const formatCheck = (result: CheckResult) => {
  const label =
    result.level === "ok" ? "OK" : result.level === "warning" ? "WARN" : "ERROR";
  const lines = [`[${label}] ${result.name}: ${result.details}`];

  if (result.fix) {
    lines.push(`      Fix:\n${result.fix}`);
  }

  return lines.join("\n");
};

export const runDevPreflight = async () => {
  const fileEnv = parseEnvFile();
  const env = {
    ...defaultEnv,
    ...fileEnv,
    ...process.env
  };
  const apiPort = parsePort(env.API_PORT, 4000);
  const runnerPort = parsePort(env.RUNNER_PORT, 4001);
  const ports = [
    ["Web", 3000],
    ["API", apiPort],
    ["Runner", runnerPort]
  ] as const;
  const results: CheckResult[] = [];

  results.push(
    existsSync(".env")
      ? {
          details: ".env exists.",
          level: "ok",
          name: ".env"
        }
      : {
          details: ".env is missing.",
          fix: "Copy .env.example to .env.",
          level: "error",
          name: ".env"
        }
  );
  results.push(...validateDevConfig(env));

  for (const [name, port] of ports) {
    const owner = findPortOwner(port);
    results.push(createPortCheckResult(name, port, owner === null, owner));
  }

  results.push(
    await checkServiceReachability({
      missingLevel: "error",
      name: "Database",
      unavailableLevel: "error",
      url: env.DATABASE_URL
    })
  );

  results.push(
    await checkServiceReachability({
      missingLevel: "warning",
      name: "Redis",
      unavailableLevel: "warning",
      url: env.REDIS_URL
    })
  );

  results.push(
    commandExists(isWindows ? "codex.cmd" : "codex", ["--version"]) ||
      (isWindows && commandExists("codex.exe", ["--version"])) ||
      (isWindows && commandExists("codex", ["--version"]))
      ? {
          details: "Codex CLI is available on the host PATH.",
          level: "ok",
          name: "Codex CLI"
        }
      : {
          details: "Codex CLI was not found on the host PATH.",
          fix: isWindows
            ? "Run where.exe codex, where.exe codex.cmd, and codex.cmd --version."
            : "Run which codex and codex --version.",
          level: "warning",
          name: "Codex CLI"
        }
  );

  const dockerAvailable = commandExists("docker", ["version"]);
  results.push(
    dockerAvailable
      ? {
          details: "Docker daemon is reachable.",
          level: "ok",
          name: "Docker"
        }
      : {
          details: "Docker is unavailable.",
          fix: "Start Docker Desktop or Docker Engine.",
          level: "warning",
          name: "Docker"
        }
  );

  results.push(
    dockerAvailable && commandExists("docker", ["image", "inspect", "sandpilot-workspace:local"])
      ? {
          details: "sandpilot-workspace:local exists.",
          level: "ok",
          name: "Workspace image"
        }
      : {
          details: "sandpilot-workspace:local was not found or Docker is unavailable.",
          fix: "Run pnpm workspace:image:build after Docker is running.",
          level: "warning",
          name: "Workspace image"
        }
  );

  console.log("Sandpilot dev preflight\n");

  for (const result of results) {
    console.log(formatCheck(result));
  }

  const errors = results.filter((result) => result.level === "error");

  if (errors.length > 0) {
    console.error(`\n${errors.length} blocking preflight check(s) failed.`);
    return 1;
  }

  console.log("\nPreflight passed. You can start Sandpilot with pnpm dev.");
  return 0;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDevPreflight()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
