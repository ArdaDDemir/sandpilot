import type { FastifyReply, FastifyRequest } from "fastify";
import { SignJWT, jwtVerify } from "jose";

export const sessionCookieName = "sandpilot_session";
const sessionTtlSeconds = 60 * 60 * 24 * 7;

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
  isProduction: boolean
) => {
  reply.setCookie(sessionCookieName, token, {
    httpOnly: true,
    maxAge: sessionTtlSeconds,
    path: "/",
    sameSite: "lax",
    secure: isProduction
  });
};

export const clearSessionCookie = (reply: FastifyReply, isProduction: boolean) => {
  reply.clearCookie(sessionCookieName, {
    httpOnly: true,
    path: "/",
    sameSite: "lax",
    secure: isProduction
  });
};

export const getSessionCookie = (request: FastifyRequest) => {
  return request.cookies[sessionCookieName];
};
