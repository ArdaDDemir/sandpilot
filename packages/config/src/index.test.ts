import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deriveRunnerToken,
  getRuntimeConfig,
  resolvePreviewBaseDomain,
  validateAuthSecret
} from "./index.js";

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

test("production auth secret rejects the value shipped in .env.example", () => {
  assert.throws(
    () => validateAuthSecret("change-this-to-a-long-random-secret", "production"),
    /AUTH_SECRET must be changed/
  );
});

test("runner token is derived from AUTH_SECRET unless RUNNER_TOKEN is set", () => {
  withEnv(
    { AUTH_SECRET: "a-secret", NODE_ENV: "development", RUNNER_TOKEN: undefined },
    () => {
      const token = getRuntimeConfig().runnerToken;
      assert.equal(token, deriveRunnerToken("a-secret"));
      assert.notEqual(token, deriveRunnerToken("another-secret"));
      assert.equal(token?.includes("a-secret"), false);
    }
  );
  withEnv({ AUTH_SECRET: "a-secret", NODE_ENV: "development", RUNNER_TOKEN: "explicit" }, () => {
    assert.equal(getRuntimeConfig().runnerToken, "explicit");
  });
});

test("production auth secret requires a long random value", () => {
  assert.throws(
    () => validateAuthSecret("short-secret", "production"),
    /AUTH_SECRET must be at least 32 characters/
  );
});

test("development accepts short secrets but never published ones", () => {
  assert.doesNotThrow(() => validateAuthSecret("short-secret", "development"));
  assert.throws(
    () => validateAuthSecret("change-this-to-a-long-random-secret", "development"),
    /AUTH_SECRET must be changed/
  );
});

test("runtime config binds the API and runner to loopback by default", () => {
  withEnv(
    {
      API_HOST: undefined,
      AUTH_SECRET: "a-secret",
      NODE_ENV: "development",
      RUNNER_HOST: undefined
    },
    () => {
      const config = getRuntimeConfig();

      assert.equal(config.apiHost, "127.0.0.1");
      assert.equal(config.runnerHost, "127.0.0.1");
    }
  );
});

test("runtime config allows explicit API and runner bind hosts", () => {
  withEnv(
    {
      API_HOST: "0.0.0.0",
      AUTH_SECRET: "a-secret",
      NODE_ENV: "development",
      RUNNER_HOST: "10.0.0.5"
    },
    () => {
      const config = getRuntimeConfig();

      assert.equal(config.apiHost, "0.0.0.0");
      assert.equal(config.runnerHost, "10.0.0.5");
    }
  );
});

test("previews get hostnames by default only where browsers resolve them", () => {
  assert.equal(
    resolvePreviewBaseDomain("", "http://localhost:4000"),
    "http://localhost:4000"
  );
  assert.equal(resolvePreviewBaseDomain("", "http://127.0.0.1:4000"), null);
  assert.equal(resolvePreviewBaseDomain("", "https://api.example.com"), null);
  assert.equal(resolvePreviewBaseDomain("off", "http://localhost:4000"), null);
  assert.equal(
    resolvePreviewBaseDomain(" previews.example.com ", "https://api.example.com"),
    "previews.example.com"
  );
});
