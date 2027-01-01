import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { AgentSessionNotice } from "@sandpilot/shared";
import { generateRequestDetails } from "web-push";
import { WebSocketServer } from "ws";
import { createSessionToken, sessionCookieName } from "./auth/session.js";
import type { AuthUserRecord } from "./auth/types.js";
import {
  createAgentNoticeHandler,
  createRunnerNoticeSubscription
} from "./notifications/agent-notices.js";
import { createPushSender, type DeliverPush } from "./notifications/push-sender.js";
import { isPushServiceEndpoint } from "./notifications/subscription.js";
import type {
  NoticeSubject,
  PushMessage,
  PushSubscriptionRecord,
  PushSubscriptionStore
} from "./notifications/types.js";
import { deriveVapidKeys } from "./notifications/vapid.js";
import { createApiServer } from "./server.js";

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

const quietLog = { error() {}, warn() {} };

const browserSubscription = (id: string) => {
  const browser = createECDH("prime256v1");
  browser.generateKeys();

  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
    keys: {
      auth: randomBytes(16).toString("base64url"),
      p256dh: browser.getPublicKey("base64url")
    }
  };
};

const createMemoryStore = () => {
  const rows: Array<PushSubscriptionRecord & { userId: string }> = [];
  const store: PushSubscriptionStore = {
    async delete(userId, endpoint) {
      const index = rows.findIndex(
        (row) => row.userId === userId && row.endpoint === endpoint
      );

      if (index >= 0) {
        rows.splice(index, 1);
      }
    },
    async listForUser(userId) {
      return rows.filter((row) => row.userId === userId);
    },
    async save(userId, subscription) {
      const index = rows.findIndex((row) => row.endpoint === subscription.endpoint);
      rows.splice(index < 0 ? rows.length : index, 1, { ...subscription, userId });
    }
  };

  return { rows, store };
};

const createServer = async (deliverPush: DeliverPush) => {
  const memory = createMemoryStore();
  const users: AuthUserRecord[] = ["user_1", "user_2"].map((id) => ({
    createdAt: new Date(),
    email: `${id}@sandpilot.local`,
    id,
    name: null,
    passwordHash: "hash",
    updatedAt: new Date()
  }));
  const server = await createApiServer({
    config,
    deliverPush,
    pushSubscriptionStore: memory.store,
    userStore: {
      async createUser() {
        throw new Error("not used");
      },
      async findUserByEmail() {
        return null;
      },
      async findUserById(id) {
        return users.find((user) => user.id === id) ?? null;
      }
    }
  });
  const call = async (
    method: "DELETE" | "GET" | "POST",
    path: string,
    payload?: object,
    userId: string | null = "user_1"
  ) =>
    server.inject({
      headers: userId
        ? {
            cookie: `${sessionCookieName}=${await createSessionToken(userId, config.authSecret)}`
          }
        : {},
      method,
      ...(payload ? { payload } : {}),
      url: `/notifications/${path}`
    });

  return { ...memory, call, server };
};

test("VAPID keys are valid, stable and specific to AUTH_SECRET", () => {
  const keys = deriveVapidKeys(config.authSecret);

  assert.deepEqual(deriveVapidKeys(config.authSecret), keys);
  assert.notEqual(deriveVapidKeys(`${config.authSecret}2`).publicKey, keys.publicKey);
  assert.equal(Buffer.from(keys.publicKey, "base64url").length, 65);
  assert.equal(Buffer.from(keys.privateKey, "base64url").length, 32);

  const request = generateRequestDetails(browserSubscription("a"), "secret text", {
    vapidDetails: { ...keys, subject: "https://example.com" }
  });
  assert.match(String(request.headers.Authorization), /^vapid t=.+, k=/);
  assert.equal(request.body?.includes("secret text"), false);
});

test("only the push services of browsers are accepted", () => {
  for (const endpoint of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc"
  ]) {
    assert.equal(isPushServiceEndpoint(endpoint), true, endpoint);
  }

  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/abc",
    "https://user@fcm.googleapis.com/abc",
    "https://fcm.googleapis.com.example.org/abc",
    "https://example.org/fcm.googleapis.com",
    "https://evilpush.apple.com.example.org/abc",
    "https://127.0.0.1/abc",
    "http://localhost:4001/rpc/workspaces/delete",
    "not a url"
  ]) {
    assert.equal(isPushServiceEndpoint(endpoint), false, endpoint);
  }
});

test("a browser subscribes, gets a test and unsubscribes", async () => {
  const delivered: Array<{ endpoint: string; message: PushMessage }> = [];
  const { call, rows, server } = await createServer(async ({ endpoint }, payload) => {
    delivered.push({ endpoint, message: JSON.parse(payload) as PushMessage });
    return { statusCode: 201 };
  });
  const subscription = browserSubscription("a");

  for (const [method, path] of [
    ["GET", "config"],
    ["POST", "subscriptions"],
    ["DELETE", "subscriptions"],
    ["POST", "test"]
  ] as const) {
    assert.equal((await call(method, path, undefined, null)).statusCode, 401);
  }

  assert.deepEqual((await call("GET", "config")).json(), {
    publicKey: deriveVapidKeys(config.authSecret).publicKey
  });
  assert.equal((await call("POST", "subscriptions", subscription)).statusCode, 204);
  assert.equal((await call("POST", "subscriptions", subscription)).statusCode, 204);
  assert.equal(rows.length, 1);
  assert.deepEqual((await call("POST", "test")).json(), { failed: 0, sent: 1 });
  assert.equal(delivered[0]?.endpoint, subscription.endpoint);
  assert.equal(delivered[0]?.message.url, "/dashboard");

  // Another account cannot remove it, and takes it over when it signs in there.
  await call("DELETE", "subscriptions", { endpoint: subscription.endpoint }, "user_2");
  assert.equal(rows[0]?.userId, "user_1");
  await call("POST", "subscriptions", subscription, "user_2");
  assert.deepEqual((await call("POST", "test")).json(), { failed: 0, sent: 0 });

  await call("DELETE", "subscriptions", { endpoint: subscription.endpoint }, "user_2");
  assert.equal(rows.length, 0);

  for (const invalid of [
    {},
    { ...subscription, endpoint: "http://localhost:4001/" },
    { ...subscription, keys: { ...subscription.keys, auth: "short" } },
    { ...subscription, keys: null }
  ]) {
    assert.equal((await call("POST", "subscriptions", invalid)).statusCode, 400);
  }

  await server.close();
});

test("expired subscriptions are removed and failures do not stop the others", async () => {
  const { rows, store } = createMemoryStore();

  for (const id of ["ok", "gone", "refused", "offline"]) {
    await store.save("user_1", {
      auth: "auth",
      endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
      p256dh: "key"
    });
  }

  const warnings: string[] = [];
  const sendPush = createPushSender({
    async deliver({ endpoint }) {
      if (endpoint.endsWith("offline")) {
        throw new Error(endpoint);
      }

      return {
        statusCode: endpoint.endsWith("gone") ? 410 : endpoint.endsWith("refused") ? 403 : 201
      };
    },
    log: { warn: (details, message) => warnings.push(JSON.stringify([details, message])) },
    store
  });

  assert.deepEqual(
    await sendPush("user_1", { body: "", tag: "", title: "", url: "/" }),
    { failed: 3, sent: 1 }
  );
  assert.deepEqual(
    rows.map((row) => row.endpoint.split("/").at(-1)),
    ["ok", "refused", "offline"]
  );
  assert.equal(warnings.length, 2);
  assert.equal(warnings.join().includes("/fcm/send/"), false);
});

test("agent notices become notifications without agent output", async () => {
  const sent: Array<[string, PushMessage]> = [];
  const stopped: string[] = [];
  const subject: NoticeSubject = {
    branchName: null,
    provider: "CLAUDE",
    userId: "user_1",
    workspaceId: "workspace_1",
    workspaceName: "Website",
    workspaceStatus: "RUNNING"
  };
  const handle = createAgentNoticeHandler({
    async findSubject(id) {
      return id === "unknown"
        ? null
        : {
            ...subject,
            branchName: id === "b" ? "fix/timer" : null,
            workspaceStatus: id === "stopped" ? "STOPPED" : "RUNNING"
          };
    },
    log: quietLog,
    async markSessionStopped(id) {
      stopped.push(id);
    },
    async sendPush(userId, message) {
      sent.push([userId, message]);
      return { failed: 0, sent: 1 };
    }
  });

  await handle({ agentSessionId: "a", type: "attention" });
  await handle({ agentSessionId: "b", asking: true, type: "attention" });
  await handle({ agentSessionId: "a", type: "ended" });
  await handle({ agentSessionId: "stopped", type: "ended" });
  await handle({ agentSessionId: "unknown", type: "ended" });

  assert.deepEqual(stopped, ["a", "stopped"]);
  assert.deepEqual(sent, [
    [
      "user_1",
      {
        body: "Website",
        tag: "a",
        title: "Claude Code is waiting for you",
        url: "/workspaces/workspace_1#agent/a"
      }
    ],
    [
      "user_1",
      {
        body: "Website, fix/timer",
        tag: "b",
        title: "Claude Code has a question for you",
        url: "/workspaces/workspace_1#agent/b"
      }
    ],
    [
      "user_1",
      {
        body: "Website",
        tag: "a",
        title: "Claude Code session ended",
        url: "/workspaces/workspace_1#agent/a"
      }
    ]
  ]);
});

test("the notice connection is authenticated and comes back after a runner restart", async () => {
  const runner = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(runner, "listening");
  const headers: Array<string | undefined> = [];
  const notices: AgentSessionNotice[] = [];
  let connections = 0;
  const finished = new Promise<void>((resolve) => {
    runner.on("connection", (socket, request) => {
      connections += 1;
      headers.push(request.headers.authorization);
      socket.send("not json");
      socket.send(JSON.stringify({ agentSessionId: `${connections}`, type: "attention" }));

      if (connections === 1) {
        socket.close();
      } else {
        setTimeout(resolve, 50);
      }
    });
  });
  const stop = createRunnerNoticeSubscription(
    `http://127.0.0.1:${(runner.address() as AddressInfo).port}/`,
    "runner-token",
    10
  )((notice) => notices.push(notice), quietLog);

  await finished;
  stop();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(connections, 2);
  assert.deepEqual(headers, ["Bearer runner-token", "Bearer runner-token"]);
  assert.deepEqual(
    notices.map((notice) => notice.agentSessionId),
    ["1", "2"]
  );

  runner.close();
});
