import assert from "node:assert/strict";
import { test } from "node:test";
import { createApiServer } from "./server.js";
import { createSessionToken, sessionCookieName } from "./auth/session.js";
import type { AuthUserRecord } from "./auth/types.js";
import type { RunnerClient } from "./runner/client.js";

const config = {
  apiPort: 4000,
  authSecret: "test-secret-with-at-least-32-characters",
  corsOrigin: "http://localhost:3000",
  databaseUrl: "postgresql://example",
  publicApiUrl: "http://localhost:4000",
  redisUrl: "redis://localhost:6379",
  runnerPort: 4001,
  runnerUrl: "http://localhost:4001",
  sandpilotSecretsDir: ".sandpilot/test-secrets",
  workspaceImage: "sandpilot-workspace:test"
};

const user: AuthUserRecord = {
  id: "user_1",
  email: "admin@sandpilot.local",
  name: "Admin",
  passwordHash: "hash",
  createdAt: new Date(),
  updatedAt: new Date()
};

const userStore = {
  async createUser(): Promise<AuthUserRecord> {
    throw new Error("createUser is not used in system tests");
  },
  async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
    return email === user.email ? user : null;
  },
  async findUserById(id: string): Promise<AuthUserRecord | null> {
    return id === user.id ? user : null;
  }
};

const authCookie = async () => {
  const token = await createSessionToken(user.id, config.authSecret);
  return `${sessionCookieName}=${token}`;
};

test("runner health proxy requires authentication", async () => {
  const runnerClient: RunnerClient = {
    async getHealth() {
      throw new Error("Runner client should not be called");
    }
  };

  const server = await createApiServer({
    config,
    runnerClient,
    userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/system/runner-health"
  });

  assert.equal(response.statusCode, 401);
  assert.equal(response.json().error, "Authentication required");

  await server.close();
});

test("runner health proxy returns runner status", async () => {
  const runnerClient: RunnerClient = {
    async getHealth() {
      return {
        codexCli: {
          available: true
        },
        secretsDir: "C:/sandpilot-test-secrets",
        status: "ok",
        service: "runner",
        version: "test"
      };
    }
  };

  const server = await createApiServer({
    config,
    runnerClient,
    userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/system/runner-health",
    headers: {
      cookie: await authCookie()
    }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    runner: {
      codexCli: {
        available: true
      },
      secretsDir: "C:/sandpilot-test-secrets",
      status: "ok",
      service: "runner",
      version: "test"
    }
  });

  await server.close();
});

test("runner health proxy returns a typed upstream error", async () => {
  const runnerClient: RunnerClient = {
    async getHealth() {
      return {
        error: {
          code: "RUNNER_UNAVAILABLE",
          message: "Runner is unavailable"
        }
      };
    }
  };

  const server = await createApiServer({
    config,
    runnerClient,
    userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/system/runner-health",
    headers: {
      cookie: await authCookie()
    }
  });

  assert.equal(response.statusCode, 502);
  assert.deepEqual(response.json(), {
    error: {
      code: "RUNNER_UNAVAILABLE",
      message: "Runner is unavailable"
    }
  });

  await server.close();
});
