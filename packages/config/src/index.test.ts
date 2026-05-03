import assert from "node:assert/strict";
import { test } from "node:test";
import { validateAuthSecret } from "./index.js";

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
