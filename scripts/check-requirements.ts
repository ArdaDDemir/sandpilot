import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

type CheckLevel = "ok" | "warning" | "error";

type CheckResult = {
  level: CheckLevel;
  name: string;
  details: string;
  fix?: string;
};

const isWindows = process.platform === "win32";

const run = (command: string, args: string[]) => {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    shell: isWindows
  });

  return {
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
    status: result.status ?? 1
  };
};

const firstLine = (value: string) => value.split(/\r?\n/)[0]?.trim() ?? "";

const checkCommand = (
  name: string,
  command: string,
  args: string[],
  fix: string
): CheckResult => {
  const result = run(command, args);

  if (result.status !== 0) {
    return {
      details: `${command} ${args.join(" ")} failed or was not found.`,
      fix,
      level: "error",
      name
    };
  }

  return {
    details: firstLine(result.output) || "available",
    level: "ok",
    name
  };
};

const checkNode = (): CheckResult => {
  const major = Number.parseInt(process.versions.node, 10);

  return major >= 22
    ? { details: process.version, level: "ok", name: "Node.js" }
    : {
        details: `${process.version} is too old.`,
        fix: "Install Node.js 22 or newer.",
        level: "error",
        name: "Node.js"
      };
};

const checkDockerCompose = (): CheckResult => {
  const result = run("docker", ["compose", "version"]);

  if (result.status !== 0) {
    return {
      details: "docker compose version failed or was not found.",
      fix: "Install Docker Compose v2 and make sure `docker compose version` works.",
      level: "error",
      name: "Docker Compose"
    };
  }

  return {
    details: firstLine(result.output) || "available",
    level: "ok",
    name: "Docker Compose"
  };
};

const checkEnvFile = (): CheckResult => {
  if (existsSync(".env")) {
    return {
      details: ".env exists",
      level: "ok",
      name: "Environment file"
    };
  }

  return {
    details: ".env is missing.",
    fix: "Copy `.env.example` to `.env` and adjust values for your machine.",
    level: "warning",
    name: "Environment file"
  };
};

const checkWorkspaceImage = (dockerAvailable: boolean): CheckResult => {
  if (!dockerAvailable) {
    return {
      details: "Skipped because Docker is unavailable.",
      fix: "Start Docker, then run `pnpm workspace:image:build`.",
      level: "warning",
      name: "Workspace image"
    };
  }

  const result = run("docker", ["image", "inspect", "sandpilot-workspace:local"]);

  if (result.status !== 0) {
    return {
      details: "sandpilot-workspace:local was not found.",
      fix: "Run `pnpm workspace:image:build`.",
      level: "warning",
      name: "Workspace image"
    };
  }

  return {
    details: "sandpilot-workspace:local exists",
    level: "ok",
    name: "Workspace image"
  };
};

const format = (result: CheckResult) => {
  const label =
    result.level === "ok" ? "OK" : result.level === "warning" ? "WARN" : "ERROR";
  const lines = [`[${label}] ${result.name}: ${result.details}`];

  if (result.fix) {
    lines.push(`      Fix: ${result.fix}`);
  }

  return lines.join("\n");
};

const main = () => {
  const dockerCheck = checkCommand(
    "Docker",
    "docker",
    ["version"],
    "Install Docker Engine or Docker Desktop and make sure the daemon is running."
  );
  const dockerAvailable = dockerCheck.level === "ok";

  const results: CheckResult[] = [
    checkNode(),
    checkCommand(
      "pnpm",
      "pnpm",
      ["--version"],
      "Install pnpm: `npm install -g pnpm@9.15.0`."
    ),
    dockerCheck,
    checkDockerCompose(),
    checkCommand(
      "Git",
      "git",
      ["--version"],
      "Install Git and make sure `git --version` works."
    ),
    checkEnvFile(),
    checkWorkspaceImage(dockerAvailable)
  ];

  console.log("Sandpilot local requirements check\n");

  for (const result of results) {
    console.log(format(result));
  }

  const errors = results.filter((result) => result.level === "error");

  if (errors.length > 0) {
    console.error(`\n${errors.length} required check(s) failed.`);
    process.exit(1);
  }

  console.log("\nRequirements check completed.");
};

main();
