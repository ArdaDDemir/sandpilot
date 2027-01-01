import type { FastifyReply, FastifyRequest } from "fastify";
import { SignJWT, jwtVerify } from "jose";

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
