import { spawnSync } from "node:child_process";

const isWindows = process.platform === "win32";

const run = (command, args, options = {}) => {
  console.log(`\n$ ${[command, ...args].join(" ")}`);
  return spawnSync(command, args, {
    shell: isWindows,
    stdio: "inherit",
    ...options
  });
};

const requiredChecks = [
  ["pnpm", ["typecheck"]],
  ["pnpm", ["lint"]],
  ["pnpm", ["--filter", "@sandpilot/api", "test"]],
  ["pnpm", ["--filter", "@sandpilot/runner", "test"]],
  ["pnpm", ["scripts:test"]],
  ["pnpm", ["--filter", "@sandpilot/db", "db:validate"]]
];

for (const [command, args] of requiredChecks) {
  const result = run(command, args);

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const dockerAvailable = run("docker", ["version"], {
  stdio: "ignore"
});

if (dockerAvailable.status !== 0) {
  console.warn("\nWarning: Docker is not available. Skipping workspace image check.");
  process.exit(0);
}

const imageExists = run("docker", ["image", "inspect", "sandpilot-workspace:local"], {
  stdio: "ignore"
});

if (imageExists.status !== 0) {
  console.warn(
    "\nWarning: Docker is available, but sandpilot-workspace:local was not found. Run pnpm workspace:image:build."
  );
} else {
  console.log("\nWorkspace image sandpilot-workspace:local exists.");
}
