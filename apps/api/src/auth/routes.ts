import type { SessionCookieOptions } from "./session.js";
import bcrypt from "bcrypt";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthResponse, AuthUser } from "@sandpilot/shared";
import { parseAuthPayload } from "./validation.js";
import {
  clearSessionCookie,
  createSessionToken,
  readSession,
  setSessionCookie
} from "./session.js";
import { closeConnections } from "./open-connections.js";
import type { AuthUserRecord, AuthUserStore } from "./types.js";

type AuthRouteOptions = {
  authSecret: string;
  sessionCookie: SessionCookieOptions;
  userStore: AuthUserStore;
};

const maxFailedLoginAttempts = 5;
const loginLockoutMs = 15 * 60 * 1000;

type LoginAttemptRecord = {
  failedAttempts: number;
  lockedUntil: number | null;
};

declare module "fastify" {
  interface FastifyRequest {
    currentSessionId?: string;
    currentUser?: AuthUser;
  }
}

const toAuthUser = (user: AuthUserRecord): AuthUser => {
  return {
    id: user.id,
    email: user.email,
    name: user.name
  };
};

const sendAuthCookie = async (
  reply: FastifyReply,
  userId: string,
  options: AuthRouteOptions
) => {
  const token = await createSessionToken(userId, options.authSecret);
  setSessionCookie(reply, token, options.sessionCookie);
};

export const createAuthMiddleware = (options: AuthRouteOptions) => {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const session = await readSession(request, options);

    if (!session) {
      return reply.code(401).send({
        error: "Authentication required"
      });
    }

    const user = await options.userStore.findUserById(session.userId);

    if (!user) {
      clearSessionCookie(reply, options.sessionCookie);
      return reply.code(401).send({
        error: "Authentication required"
      });
    }

    request.currentSessionId = session.id;
    request.currentUser = toAuthUser(user);
  };
};

export const registerAuthRoutes = async (
  server: FastifyInstance,
  options: AuthRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);
  const loginAttempts = new Map<string, LoginAttemptRecord>();

  const loginAttemptKey = (request: FastifyRequest, email: string) => {
    return `${request.ip}:${email}`;
  };

  const isLoginLocked = (key: string) => {
    const record = loginAttempts.get(key);

    if (!record?.lockedUntil) {
      return false;
    }

    if (record.lockedUntil <= Date.now()) {
      loginAttempts.delete(key);
      return false;
    }

    return true;
  };

  const recordFailedLogin = (key: string) => {
    const existing = loginAttempts.get(key);
    const record =
      existing && (!existing.lockedUntil || existing.lockedUntil > Date.now())
        ? existing
        : {
            failedAttempts: 0,
            lockedUntil: null
          };

    record.failedAttempts += 1;

    if (record.failedAttempts >= maxFailedLoginAttempts) {
      record.lockedUntil = Date.now() + loginLockoutMs;
    }

    loginAttempts.set(key, record);
  };

  server.post("/auth/register", async (request, reply) => {
    const parsed = parseAuthPayload(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    if (!options.userStore.createInitialUser) {
      return reply.code(503).send({
        error: "Initial user registration is not configured"
      });
    }

    const passwordHash = await bcrypt.hash(parsed.value.password, 12);
    const user = await options.userStore.createInitialUser({
      email: parsed.value.email,
      name: parsed.value.name ?? null,
      passwordHash
    });

    if (!user) {
      return reply.code(403).send({
        error: "Registration is closed after initial setup"
      });
    }

    await sendAuthCookie(reply, user.id, options);

    return reply.code(201).send({
      user: toAuthUser(user)
    } satisfies AuthResponse);
  });

  server.post("/auth/login", async (request, reply) => {
    const parsed = parseAuthPayload(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    const rateLimitKey = loginAttemptKey(request, parsed.value.email);

    if (isLoginLocked(rateLimitKey)) {
      return reply.code(429).send({
        error: "Too many login attempts. Try again later."
      });
    }

    const user = await options.userStore.findUserByEmail(parsed.value.email);

    if (!user?.passwordHash) {
      recordFailedLogin(rateLimitKey);
      return reply.code(401).send({
        error: "Invalid email or password"
      });
    }

    const passwordMatches = await bcrypt.compare(
      parsed.value.password,
      user.passwordHash
    );

    if (!passwordMatches) {
      recordFailedLogin(rateLimitKey);
      return reply.code(401).send({
        error: "Invalid email or password"
      });
    }

    loginAttempts.delete(rateLimitKey);
    await sendAuthCookie(reply, user.id, options);

    return {
      user: toAuthUser(user)
    } satisfies AuthResponse;
  });

  server.post("/auth/logout", async (request, reply) => {
    const session = await readSession(request, options);

    if (session) {
      await options.userStore.endSession?.(session.id);
      closeConnections(session.id);
    }

    clearSessionCookie(reply, options.sessionCookie);

    return {
      ok: true
    };
  });

  server.get(
    "/auth/me",
    {
      preHandler: authenticate
    },
    async (request) => {
      return {
        user: request.currentUser
      };
    }
  );
};
