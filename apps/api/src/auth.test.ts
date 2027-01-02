import assert from "node:assert/strict";
import { test } from "node:test";
import bcrypt from "bcrypt";
import { createApiServer } from "./server.js";
import type { AuthUserRecord } from "./auth/types.js";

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

const createMemoryStore = () => {
  const ended = new Set<string>();
  const users: AuthUserRecord[] = [];

  return {
    users,
    store: {
      async createUser(input: {
        email: string;
        name: string | null;
        passwordHash: string;
      }): Promise<AuthUserRecord> {
        const now = new Date();
        const user = {
          id: `user_${users.length + 1}`,
          email: input.email,
          name: input.name,
          passwordHash: input.passwordHash,
          createdAt: now,
          updatedAt: now
        };
        users.push(user);
        return user;
      },
      async endSession(id: string) {
        ended.add(id);
      },
      async hasSessionEnded(id: string) {
        return ended.has(id);
      },
      async createInitialUser(input: {
        email: string;
        name: string | null;
        passwordHash: string;
      }): Promise<AuthUserRecord | null> {
        if (users.length > 0) {
          return null;
        }

        return this.createUser(input);
      },
      async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
        return users.find((user) => user.email === email) ?? null;
      },
      async findUserById(id: string): Promise<AuthUserRecord | null> {
        return users.find((user) => user.id === id) ?? null;
      }
    }
  };
};

const sessionCookieFrom = (setCookie: string | string[] | undefined) => {
  const cookies = Array.isArray(setCookie) ? setCookie : [setCookie ?? ""];
  const sessionCookie = cookies.find((cookie) =>
    cookie.startsWith("sandpilot_session=")
  );

  assert.ok(sessionCookie, "expected sandpilot_session cookie");
  assert.match(sessionCookie, /HttpOnly/i);

  return sessionCookie.split(";")[0];
};

test("register creates a user with a hashed password and returns a session cookie", async () => {
  const memory = createMemoryStore();
  const server = await createApiServer({
    config,
    userStore: memory.store
  });

  const response = await server.inject({
    method: "POST",
    url: "/auth/register",
    payload: {
      email: "Admin@Sandpilot.Local",
      password: "correct horse battery staple",
      name: "Admin"
    }
  });

  assert.equal(response.statusCode, 201);
  assert.equal(response.json().user.email, "admin@sandpilot.local");
  assert.notEqual(memory.users[0]?.passwordHash, "correct horse battery staple");
  assert.equal(
    await bcrypt.compare(
      "correct horse battery staple",
      memory.users[0]?.passwordHash ?? ""
    ),
    true
  );
  sessionCookieFrom(response.headers["set-cookie"]);

  await server.close();
});

test("register closes public account creation after the initial user exists", async () => {
  const memory = createMemoryStore();
  const server = await createApiServer({
    config,
    userStore: memory.store
  });

  const payload = {
    email: "admin@sandpilot.local",
    password: "correct horse battery staple"
  };

  assert.equal(
    (
      await server.inject({
        method: "POST",
        url: "/auth/register",
        payload
      })
    ).statusCode,
    201
  );

  const secondUser = await server.inject({
    method: "POST",
    url: "/auth/register",
    payload: {
      email: "second@sandpilot.local",
      password: "correct horse battery staple"
    }
  });

  assert.equal(secondUser.statusCode, 403);
  assert.equal(secondUser.json().error, "Registration is closed after initial setup");
  assert.equal(memory.users.length, 1);

  await server.close();
});

test("login issues a cookie and me returns the current user", async () => {
  const memory = createMemoryStore();
  const passwordHash = await bcrypt.hash("correct horse battery staple", 12);
  await memory.store.createUser({
    email: "admin@sandpilot.local",
    name: "Admin",
    passwordHash
  });

  const server = await createApiServer({
    config,
    userStore: memory.store
  });

  const login = await server.inject({
    method: "POST",
    url: "/auth/login",
    payload: {
      email: "admin@sandpilot.local",
      password: "correct horse battery staple"
    }
  });

  assert.equal(login.statusCode, 200);
  const cookie = sessionCookieFrom(login.headers["set-cookie"]);

  const me = await server.inject({
    method: "GET",
    url: "/auth/me",
    headers: {
      cookie
    }
  });

  assert.equal(me.statusCode, 200);
  assert.equal(me.json().user.email, "admin@sandpilot.local");

  await server.close();
});

test("login rejects bad credentials", async () => {
  const memory = createMemoryStore();
  const passwordHash = await bcrypt.hash("correct horse battery staple", 12);
  await memory.store.createUser({
    email: "admin@sandpilot.local",
    name: "Admin",
    passwordHash
  });

  const server = await createApiServer({
    config,
    userStore: memory.store
  });

  const response = await server.inject({
    method: "POST",
    url: "/auth/login",
    payload: {
      email: "admin@sandpilot.local",
      password: "wrong password"
    }
  });

  assert.equal(response.statusCode, 401);
  assert.equal(response.json().error, "Invalid email or password");

  await server.close();
});

test("login rate limits repeated bad credentials before checking a valid password", async () => {
  const memory = createMemoryStore();
  const passwordHash = await bcrypt.hash("correct horse battery staple", 12);
  await memory.store.createUser({
    email: "admin@sandpilot.local",
    name: "Admin",
    passwordHash
  });

  const server = await createApiServer({
    config,
    userStore: memory.store
  });

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await server.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "admin@sandpilot.local",
        password: "wrong password"
      }
    });

    assert.equal(response.statusCode, 401);
    assert.equal(response.json().error, "Invalid email or password");
  }

  const locked = await server.inject({
    method: "POST",
    url: "/auth/login",
    payload: {
      email: "admin@sandpilot.local",
      password: "correct horse battery staple"
    }
  });

  assert.equal(locked.statusCode, 429);
  assert.equal(locked.json().error, "Too many login attempts. Try again later.");

  await server.close();
});

test("me requires an authenticated request", async () => {
  const memory = createMemoryStore();
  const server = await createApiServer({
    config,
    userStore: memory.store
  });

  const response = await server.inject({
    method: "GET",
    url: "/auth/me"
  });

  assert.equal(response.statusCode, 401);
  assert.equal(response.json().error, "Authentication required");

  await server.close();
});

test("logout clears the session cookie", async () => {
  const memory = createMemoryStore();
  const server = await createApiServer({
    config,
    userStore: memory.store
  });

  const response = await server.inject({
    method: "POST",
    url: "/auth/logout"
  });

  assert.equal(response.statusCode, 200);
  const setCookie = response.headers["set-cookie"];
  const cookie = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  assert.match(cookie ?? "", /sandpilot_session=/);
  assert.match(cookie ?? "", /Max-Age=0/i);

  await server.close();
});

test("a copied cookie ends with the logout, and other logins stay", async () => {
  const memory = createMemoryStore();
  const server = await createApiServer({
    config,
    userStore: memory.store
  });
  const payload = { email: "admin@sandpilot.local", password: "correct horse battery staple" };
  const first = sessionCookieFrom(
    (await server.inject({ method: "POST", payload, url: "/auth/register" })).headers["set-cookie"]
  );
  const second = sessionCookieFrom(
    (await server.inject({ method: "POST", payload, url: "/auth/login" })).headers["set-cookie"]
  );
  const statusOf = async (cookie = "") =>
    (await server.inject({ headers: { cookie }, url: "/auth/me" })).statusCode;

  assert.equal(await statusOf(first), 200);
  await server.inject({ headers: { cookie: first }, method: "POST", url: "/auth/logout" });
  assert.equal(await statusOf(first), 401);
  assert.equal(await statusOf(second), 200);

  // The last character of a signature has two bits that nobody reads.
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const last = letters.indexOf(first?.at(-1) ?? "");
  const sameSignature = `${first?.slice(0, -1)}${letters[last ^ 1]}`;
  assert.notEqual(sameSignature, first);
  assert.equal(await statusOf(sameSignature), 401);

  await server.close();
});

test("auth payloads require a valid email and password length", async () => {
  const memory = createMemoryStore();
  const server = await createApiServer({
    config,
    userStore: memory.store
  });

  const badEmail = await server.inject({
    method: "POST",
    url: "/auth/register",
    payload: {
      email: "not-an-email",
      password: "correct horse battery staple"
    }
  });
  assert.equal(badEmail.statusCode, 400);
  assert.equal(badEmail.json().error, "Enter a valid email address");

  const shortPassword = await server.inject({
    method: "POST",
    url: "/auth/login",
    payload: {
      email: "admin@sandpilot.local",
      password: "short"
    }
  });
  assert.equal(shortPassword.statusCode, 400);
  assert.equal(shortPassword.json().error, "Password must be at least 8 characters");

  await server.close();
});

test("the session cookie covers sibling hosts only when a domain is configured", async () => {
  for (const cookieDomain of [null, "example.com"]) {
    const memory = createMemoryStore();
    const server = await createApiServer({
      config: { ...config, cookieDomain, publicApiUrl: "https://api.example.com" },
      userStore: memory.store
    });

    for (const url of ["/auth/register", "/auth/logout"]) {
      const response = await server.inject({
        method: "POST",
        payload: { email: "first@example.com", password: "correct horse battery staple" },
        url
      });
      const cookie = String(response.headers["set-cookie"]);

      assert.match(cookie, /; Secure/);
      assert.equal(/; Domain=example\.com/.test(cookie), cookieDomain !== null);
    }

    await server.close();
  }
});
