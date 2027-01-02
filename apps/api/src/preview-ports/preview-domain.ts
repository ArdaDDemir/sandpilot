import { createHmac } from "node:crypto";
import type { RuntimeConfig } from "@sandpilot/config";
import { SignJWT, jwtVerify } from "jose";

/** Where previews get a hostname each, for example https://<id>.preview.example. */
export type PreviewDomain = {
  /** Includes the port when it is not the default one. */
  host: string;
  /** True when browsers accept Secure cookies there. */
  secure: boolean;
  protocol: "http:" | "https:";
};

export const previewCookieName = "sandpilot_preview";
export const previewSessionPath = "/__sandpilot/session";
export const previewSessionSeconds = 60 * 60 * 12;
const openTokenSeconds = 60;

// Preview ids come from the database. The length keeps names such as "api" and "www",
// which can share the parent domain, out of the pattern.
const previewIdPattern = /^[a-z0-9]{16,63}$/;

export const parsePreviewDomain = (
  value: string | null | undefined
): PreviewDomain | null => {
  const raw = value?.trim();

  if (!raw) {
    return null;
  }

  let url: URL;

  try {
    url = new URL(raw.includes("://") ? raw : `https://${raw}`);
  } catch {
    throw new Error("PREVIEW_BASE_DOMAIN must be a domain such as preview.example.com");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("PREVIEW_BASE_DOMAIN must use http or https");
  }

  return {
    host: url.host,
    protocol: url.protocol,
    secure:
      url.protocol === "https:" ||
      url.hostname === "localhost" ||
      url.hostname.endsWith(".localhost")
  };
};

export const previewDomainFor = (config: RuntimeConfig) =>
  parsePreviewDomain(config.previewBaseDomain);

export const previewOriginFor = (domain: PreviewDomain, previewPortId: string) =>
  `${domain.protocol}//${previewPortId}.${domain.host}`;

export const previewIdFromHost = (
  domain: PreviewDomain,
  hostHeader: string | undefined
) => {
  const [id = "", ...rest] = (hostHeader ?? "").toLowerCase().split(".");
  const defaultPort = domain.protocol === "https:" ? /:443$/ : /:80$/;

  return rest.join(".").replace(defaultPort, "") === domain.host &&
    previewIdPattern.test(id)
    ? id
    : null;
};

// Signed with their own key, so a preview token is never accepted as a dashboard session.
const previewKey = (authSecret: string) =>
  createHmac("sha256", authSecret).update("sandpilot-preview-session").digest();

type PreviewTokenUse = "cookie" | "open";

export type PreviewAccess = {
  previewPortId: string;
  /** The login that opened the preview. Access ends together with it. */
  sessionId: string;
  userId: string;
};

export const createPreviewToken = (
  { previewPortId, sessionId, userId }: PreviewAccess,
  use: PreviewTokenUse,
  authSecret: string
) =>
  new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setAudience(`${use}:${previewPortId}`)
    .setIssuedAt()
    .setExpirationTime(`${use === "open" ? openTokenSeconds : previewSessionSeconds}s`)
    .sign(previewKey(authSecret));

export const verifyPreviewToken = async (
  token: string | undefined,
  previewPortId: string,
  use: PreviewTokenUse,
  authSecret: string
) => {
  if (!token) {
    return null;
  }

  try {
    const verified = await jwtVerify(token, previewKey(authSecret), {
      algorithms: ["HS256"],
      audience: `${use}:${previewPortId}`
    });

    const { sid: sessionId, sub: userId } = verified.payload;

    return userId && typeof sessionId === "string" ? { sessionId, userId } : null;
  } catch {
    return null;
  }
};
