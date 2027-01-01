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

test("system diagnostics requires authentication", async () => {
  const runnerClient: RunnerClient = {
    async getHealth() {
      throw new Error("Runner health should not be called");
    },
    async getDiagnostics() {
      throw new Error("Runner diagnostics should not be called");
    }
  };

  const server = await createApiServer({
    config,
    diagnosticChecks: {
      async checkDatabase() {}
    },
    runnerClient,
    userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/system/diagnostics"
  });

  assert.equal(response.statusCode, 401);
  assert.equal(response.json().error, "Authentication required");

  await server.close();
});

test("system diagnostics combines API and runner checks", async () => {
  const runnerClient: RunnerClient = {
    async getHealth() {
      throw new Error("Runner health should not be called");
    },
    async getDiagnostics() {
      return {
        checkedAt: "2026-05-02T00:00:00.000Z",
        checks: [
          {
            id: "docker",
            label: "Docker daemon",
            message: "Docker daemon is reachable.",
            status: "OK"
          }
        ],
        service: "runner"
      };
    }
  };

  const server = await createApiServer({
    config: {
      ...config,
      previewBaseDomain: null
    },
    diagnosticChecks: {
      async checkDatabase() {}
    },
    runnerClient,
    userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/system/diagnostics",
    headers: {
      cookie: await authCookie()
    }
  });

  assert.equal(response.statusCode, 200);
  const body = response.json();

  assert.equal(body.service, "api");
  assert.equal(body.runner.service, "runner");
  assert.equal(
    body.checks.find((check: { id: string }) => check.id === "database").status,
    "OK"
  );
  assert.equal(
    body.checks.find((check: { id: string }) => check.id === "runner").status,
    "OK"
  );
  assert.equal(
    body.checks.find((check: { id: string }) => check.id === "preview").status,
    "OK"
  );

  await server.close();
});

test("system diagnostics reports runner and database failures", async () => {
  const runnerClient: RunnerClient = {
    async getHealth() {
      throw new Error("Runner health should not be called");
    },
    async getDiagnostics() {
      return {
        error: {
          code: "RUNNER_UNAVAILABLE",
          message: "connect ECONNREFUSED"
        }
      };
    }
  };

  const server = await createApiServer({
    config,
    diagnosticChecks: {
      async checkDatabase() {
        throw new Error("database unavailable");
      }
    },
    runnerClient,
    userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/system/diagnostics",
    headers: {
      cookie: await authCookie()
    }
  });

  assert.equal(response.statusCode, 200);
  const body = response.json();
  assert.equal(body.runner, null);
  assert.equal(
    body.checks.find((check: { id: string }) => check.id === "database").status,
    "ERROR"
  );
  assert.equal(
    body.checks.find((check: { id: string }) => check.id === "runner").status,
    "ERROR"
  );

  await server.close();
});

test("system diagnostics reports API configuration risks", async () => {
  const runnerClient: RunnerClient = {
    async getHealth() {
      throw new Error("Runner health should not be called");
    },
    async getDiagnostics() {
      return {
        checkedAt: "2026-05-02T00:00:00.000Z",
        checks: [],
        service: "runner"
      };
    }
  };

  const server = await createApiServer({
    config: {
      ...config,
      authSecret: "short",
      corsOrigin: "http://localhost:3001",
      publicApiUrl: "http://localhost:4000",
      previewBaseDomain: null,
      runnerHost: "0.0.0.0",
      runnerPort: 4001,
      runnerUrl: "http://localhost:4999"
    },
    diagnosticChecks: {
      async checkDatabase() {}
    },
    runnerClient,
    userStore
  });

  const response = await server.inject({
    method: "GET",
    url: "/system/diagnostics",
    headers: {
      cookie: `${sessionCookieName}=${await createSessionToken(user.id, "short")}`
    }
  });

  assert.equal(response.statusCode, 200);
  const body = response.json();
  const checks = body.checks as Array<{ id: string; status: string; message: string }>;

  assert.equal(checks.find((check) => check.id === "auth-secret")?.status, "ERROR");
  assert.equal(checks.find((check) => check.id === "runner-host")?.status, "WARNING");
  assert.equal(checks.find((check) => check.id === "runner-url-port")?.status, "ERROR");
  assert.equal(checks.find((check) => check.id === "api-cors-origin")?.status, "OK");
  assert.equal(checks.find((check) => check.id === "preview")?.status, "OK");

  await server.close();
});

test("diagnostics report dashboard and API hosts that cannot share a cookie", async () => {
  const runnerClient: RunnerClient = {
    async getHealth() {
      throw new Error("The runner is not needed for this check");
    }
  };
  const statusFor = async (
    publicApiUrl: string,
    corsOrigin: string,
    cookieDomain: string | null = null
  ) => {
    const server = await createApiServer({
      config: { ...config, cookieDomain, corsOrigin, publicApiUrl },
      diagnosticChecks: { async checkDatabase() {} },
      runnerClient,
      userStore
    });
    const response = await server.inject({
      headers: {
        cookie: await authCookie()
      },
      url: "/system/diagnostics"
    });
    await server.close();

    return (response.json().checks as Array<{ id: string; status: string }>).find(
      (check) => check.id === "api-cors-origin"
    )?.status;
  };

  assert.equal(await statusFor("http://127.0.0.1:4000", "http://localhost:3000"), "ERROR");
  const api = "https://api.example.com";
  assert.equal(await statusFor(api, "https://app.example.com"), "ERROR");
  assert.equal(await statusFor(api, "https://app.example.com", "example.com"), "OK");
  assert.equal(await statusFor(api, "https://app.example.org", "example.com"), "ERROR");
  assert.equal(await statusFor(api, "https://badexample.com", "example.com"), "ERROR");
});
