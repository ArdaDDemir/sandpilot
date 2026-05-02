import bcrypt from "bcrypt";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthResponse, AuthUser } from "@sandpilot/shared";
import { parseAuthPayload } from "./validation.js";
import {
  clearSessionCookie,
  createSessionToken,
  getSessionCookie,
  setSessionCookie,
  verifySessionToken
} from "./session.js";
import type { AuthUserRecord, AuthUserStore } from "./types.js";

type AuthRouteOptions = {
  authSecret: string;
  isProduction: boolean;
  userStore: AuthUserStore;
};

declare module "fastify" {
  interface FastifyRequest {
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
  setSessionCookie(reply, token, options.isProduction);
};

export const createAuthMiddleware = (options: AuthRouteOptions) => {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = await verifySessionToken(
      getSessionCookie(request),
      options.authSecret
    );

    if (!userId) {
      return reply.code(401).send({
        error: "Authentication required"
      });
    }

    const user = await options.userStore.findUserById(userId);

    if (!user) {
      clearSessionCookie(reply, options.isProduction);
      return reply.code(401).send({
        error: "Authentication required"
      });
    }

    request.currentUser = toAuthUser(user);
  };
};

export const registerAuthRoutes = async (
  server: FastifyInstance,
  options: AuthRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);

  server.post("/auth/register", async (request, reply) => {
    const parsed = parseAuthPayload(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    const existingUser = await options.userStore.findUserByEmail(
      parsed.value.email
    );

    if (existingUser) {
      return reply.code(409).send({
        error: "Email is already registered"
      });
    }

    const passwordHash = await bcrypt.hash(parsed.value.password, 12);
    const user = await options.userStore.createUser({
      email: parsed.value.email,
      name: parsed.value.name ?? null,
      passwordHash
    });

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

    const user = await options.userStore.findUserByEmail(parsed.value.email);

    if (!user?.passwordHash) {
      return reply.code(401).send({
        error: "Invalid email or password"
      });
    }

    const passwordMatches = await bcrypt.compare(
      parsed.value.password,
      user.passwordHash
    );

    if (!passwordMatches) {
      return reply.code(401).send({
        error: "Invalid email or password"
      });
    }

    await sendAuthCookie(reply, user.id, options);

    return {
      user: toAuthUser(user)
    } satisfies AuthResponse;
  });

  server.post("/auth/logout", async (_request, reply) => {
    clearSessionCookie(reply, options.isProduction);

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
