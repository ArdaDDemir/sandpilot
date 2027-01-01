import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const scriptPath = "scripts/install-ubuntu.sh";
const script = readFileSync(scriptPath, "utf8");

test("ubuntu installer uses strict shell mode and targets the public repository", () => {
  assert.match(script, /^set -Eeuo pipefail/m);
  assert.match(script, /https:\/\/github\.com\/ArdaDDemir\/sandpilot\.git/);
  assert.match(script, /Usage:/);
});

test("ubuntu installer keeps alpha defaults private and generates secrets", () => {
  assert.match(script, /WEB_HOST="127\.0\.0\.1"/);
  assert.match(script, /API_HOST="127\.0\.0\.1"/);
  assert.match(script, /RUNNER_HOST="127\.0\.0\.1"/);
  assert.match(script, /AUTH_SECRET="\$auth_secret"/);
  assert.match(script, /SANDPILOT_SEED_PASSWORD="\$ADMIN_PASSWORD"/);
  assert.match(script, /chmod 600 \.env/);
  assert.doesNotMatch(script, /AUTH_SECRET="change-this-to-a-long-random-secret"/);
});

test("ubuntu installer runs the expected bootstrap and verification commands", () => {
  assert.match(script, /pnpm install --frozen-lockfile/);
  assert.match(script, /docker compose -f infra\/docker-compose\.yml up -d/);
  assert.match(script, /pnpm db:migrate:deploy/);
  assert.match(script, /run pnpm build/);
  assert.doesNotMatch(script, /corepack (enable|prepare)/);
  assert.match(script, /pnpm db:seed/);
  assert.match(script, /pnpm workspace:image:build/);
  assert.match(script, /pnpm check:requirements/);
  assert.match(script, /pnpm smoke:local/);
});

test("ubuntu installer can rerun against branches or tags without overwriting local changes", () => {
  assert.match(script, /git diff --quiet/);
  assert.match(script, /git fetch --tags origin/);
  assert.match(script, /refs\/remotes\/origin\/\$BRANCH/);
  assert.match(script, /git checkout "\$BRANCH"/);
});

test("ubuntu installer shell syntax is valid when bash is available", () => {
  const result = spawnSync("bash", ["-n", scriptPath], {
    encoding: "utf8",
    shell: process.platform === "win32"
  });

  if (
    result.error?.message.includes("ENOENT") ||
    result.stderr.includes("execvpe(/bin/bash) failed")
  ) {
    return;
  }

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
