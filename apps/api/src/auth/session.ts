import { createHash, randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { SignJWT, jwtVerify } from "jose";
import type { AuthUserStore } from "./types.js";

export const sessionCookieName = "sandpilot_session";
const sessionTtlSeconds = 60 * 60 * 24 * 7;

export type SessionCookieOptions = {
  /** Needed when the dashboard and the API use different hostnames. */
  domain?: string;
  secure: boolean;
};

const secretKey = (secret: string) => new TextEncoder().encode(secret);

export const createSessionToken = async (userId: string, secret: string) => {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    // Two logins in the same second would otherwise be the same session.
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${sessionTtlSeconds}s`)
    .sign(secretKey(secret));
};

export const verifySessionToken = async (
  token: string | undefined,
  secret: string
) => {
  if (!token) {
    return null;
  }

  try {
    const verified = await jwtVerify(token, secretKey(secret));
    return verified.payload.sub ?? null;
  } catch {
    return null;
  }
};

export const setSessionCookie = (
  reply: FastifyReply,
  token: string,
  sessionCookie: SessionCookieOptions
) => {
  reply.setCookie(sessionCookieName, token, {
    ...sessionCookie,
    httpOnly: true,
    maxAge: sessionTtlSeconds,
    path: "/",
    sameSite: "lax"
  });
};

export const clearSessionCookie = (
  reply: FastifyReply,
  sessionCookie: SessionCookieOptions
) => {
  reply.clearCookie(sessionCookieName, {
    ...sessionCookie,
    httpOnly: true,
    path: "/",
    sameSite: "lax"
  });
};

export const getSessionCookie = (request: FastifyRequest) => {
  return request.cookies[sessionCookieName];
};

export type LoginSession = { id: string; userId: string };

/** Leaves out the signature, because its last character can be written in several ways. */
const sessionIdOf = (token: string) =>
  createHash("sha256").update(token.slice(0, token.lastIndexOf("."))).digest("base64url");

/** Null without a valid session, and for one that ended with a logout. */
export const readSession = async (
  request: FastifyRequest,
  { authSecret, userStore }: { authSecret: string; userStore: AuthUserStore }
): Promise<LoginSession | null> => {
  const token = getSessionCookie(request);
  const userId = await verifySessionToken(token, authSecret);

  if (!token || !userId) {
    return null;
  }

  const id = sessionIdOf(token);

  return (await userStore.hasSessionEnded?.(id)) ? null : { id, userId };
};
