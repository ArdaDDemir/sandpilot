import assert from "node:assert/strict";
import { test } from "node:test";
import { getRuntimeConfig, validateAuthSecret } from "./index.js";

const withEnv = (env: Record<string, string | undefined>, fn: () => void) => {
  const previous: Record<string, string | undefined> = {};

  for (const key of Object.keys(env)) {
    previous[key] = process.env[key];

    if (env[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = env[key];
    }
  }

  try {
    fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
};

test("production auth secret rejects the public default value", () => {
  assert.throws(
    () =>
      validateAuthSecret(
        "dev-only-change-this-secret-before-running-sandpilot",
        "production"
      ),
    /AUTH_SECRET must be changed/
  );
});

test("production auth secret requires a long random value", () => {
  assert.throws(
    () => validateAuthSecret("short-secret", "production"),
    /AUTH_SECRET must be at least 32 characters/
  );
});

test("development auth secret keeps local setup permissive", () => {
  assert.doesNotThrow(() => validateAuthSecret("short-secret", "development"));
});

test("runtime config keeps the runner private by default", () => {
  withEnv(
    {
      API_HOST: undefined,
      NODE_ENV: "development",
      RUNNER_HOST: undefined
    },
    () => {
      const config = getRuntimeConfig();

      assert.equal(config.apiHost, "0.0.0.0");
      assert.equal(config.runnerHost, "127.0.0.1");
    }
  );
});

test("runtime config allows explicit API and runner bind hosts", () => {
  withEnv(
    {
      API_HOST: "127.0.0.1",
      NODE_ENV: "development",
      RUNNER_HOST: "10.0.0.5"
    },
    () => {
      const config = getRuntimeConfig();

      assert.equal(config.apiHost, "127.0.0.1");
      assert.equal(config.runnerHost, "10.0.0.5");
    }
  );
});
