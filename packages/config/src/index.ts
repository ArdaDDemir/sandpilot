import { createHmac } from "node:crypto";

export type RuntimeConfig = {
  authSecret: string;
  cookieDomain?: string | null;
  corsOrigin: string;
  databaseUrl: string;
  previewBaseDomain?: string | null;
  sandpilotSecretsDir: string;
  /** Host names that new workspaces can reach. Empty means no limit. */
  workspaceAllowedHosts?: string;
  workspaceImage: string;
  apiHost?: string;
  apiPort: number;
  runnerHost?: string;
  runnerPort: number;
  runnerUrl: string;
  runnerToken?: string;
  publicApiUrl: string;
};

const defaultAuthSecret = "dev-only-change-this-secret-before-running-sandpilot";

// Values published in this repository. They are never acceptable as real secrets.
const publicAuthSecrets = new Set([
  defaultAuthSecret,
  "change-this-to-a-long-random-secret"
]);

export const isPublicAuthSecret = (authSecret: string) =>
  publicAuthSecrets.has(authSecret);

/**
 * The API and the runner share AUTH_SECRET, so the runner RPC token is derived
 * from it. Split-host installs can set RUNNER_TOKEN on both sides instead.
 */
export const deriveRunnerToken = (authSecret: string) =>
  createHmac("sha256", authSecret).update("sandpilot-runner-rpc").digest("hex");

const readEnv = (name: string, fallback: string): string => {
  return process.env[name] ?? fallback;
};

const readPort = (name: string, fallback: number): number => {
  const value = Number.parseInt(process.env[name] ?? `${fallback}`, 10);
  return Number.isNaN(value) ? fallback : value;
};

export const validateAuthSecret = (
  authSecret: string,
  nodeEnv = process.env.NODE_ENV
) => {
  // The runner token is derived from this value, so a published one would let any
  // process that reaches the runner control Docker. That includes development.
  if (isPublicAuthSecret(authSecret)) {
    throw new Error(
      "AUTH_SECRET must be changed: it is unset or uses a value published in the Sandpilot repository"
    );
  }

  if (nodeEnv === "production" && authSecret.length < 32) {
    throw new Error("AUTH_SECRET must be at least 32 characters in production");
  }
};

/**
 * Browsers resolve every name under localhost to this machine, so previews get their
 * own hostnames without any setup. "off" keeps them under an API path instead.
 */
export const resolvePreviewBaseDomain = (value: string, publicApiUrl: string) => {
  const domain = value.trim();

  if (domain.toLowerCase() === "off") {
    return null;
  }

  return domain || (/^http:\/\/localhost(?::\d+)?\/*$/i.test(publicApiUrl) ? publicApiUrl : null);
};

export const getRuntimeConfig = (): RuntimeConfig => {
  const authSecret = readEnv("AUTH_SECRET", defaultAuthSecret);
  validateAuthSecret(authSecret);
  const publicApiUrl = readEnv("NEXT_PUBLIC_API_URL", "http://localhost:4000");

  return {
    authSecret,
    cookieDomain: readEnv("COOKIE_DOMAIN", "").trim().replace(/^\./, "") || null,
    corsOrigin: readEnv("CORS_ORIGIN", "http://localhost:3000"),
    databaseUrl: readEnv(
      "DATABASE_URL",
      "postgresql://sandpilot:sandpilot@127.0.0.1:15432/sandpilot?schema=public"
    ),
    previewBaseDomain: resolvePreviewBaseDomain(
      readEnv("PREVIEW_BASE_DOMAIN", ""),
      publicApiUrl
    ),
    sandpilotSecretsDir: readEnv("SANDPILOT_SECRETS_DIR", ".sandpilot/secrets"),
    workspaceAllowedHosts: readEnv("SANDPILOT_WORKSPACE_ALLOWED_HOSTS", ""),
    workspaceImage: readEnv("SANDPILOT_WORKSPACE_IMAGE", "sandpilot-workspace:local"),
    apiHost: readEnv("API_HOST", "127.0.0.1"),
    apiPort: readPort("API_PORT", 4000),
    runnerHost: readEnv("RUNNER_HOST", "127.0.0.1"),
    runnerPort: readPort("RUNNER_PORT", 4001),
    runnerUrl: readEnv("RUNNER_URL", "http://localhost:4001"),
    runnerToken: readEnv("RUNNER_TOKEN", "").trim() || deriveRunnerToken(authSecret),
    publicApiUrl
  };
};
