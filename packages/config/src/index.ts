export type RuntimeConfig = {
  authSecret: string;
  corsOrigin: string;
  databaseUrl: string;
  redisUrl: string;
  previewBaseDomain?: string | null;
  sandpilotSecretsDir: string;
  workspaceImage: string;
  apiHost?: string;
  apiPort: number;
  runnerHost?: string;
  runnerPort: number;
  runnerUrl: string;
  publicApiUrl: string;
};

const defaultAuthSecret = "dev-only-change-this-secret-before-running-sandpilot";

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
  if (nodeEnv !== "production") {
    return;
  }

  if (authSecret === defaultAuthSecret) {
    throw new Error(
      "AUTH_SECRET must be changed before running Sandpilot in production"
    );
  }

  if (authSecret.length < 32) {
    throw new Error("AUTH_SECRET must be at least 32 characters in production");
  }
};

export const getRuntimeConfig = (): RuntimeConfig => {
  const authSecret = readEnv("AUTH_SECRET", defaultAuthSecret);
  validateAuthSecret(authSecret);

  return {
    authSecret,
    corsOrigin: readEnv("CORS_ORIGIN", "http://localhost:3000"),
    databaseUrl: readEnv(
      "DATABASE_URL",
      "postgresql://sandpilot:sandpilot@localhost:5432/sandpilot?schema=public"
    ),
    redisUrl: readEnv("REDIS_URL", "redis://localhost:6379"),
    previewBaseDomain: readEnv("PREVIEW_BASE_DOMAIN", "").trim() || null,
    sandpilotSecretsDir: readEnv("SANDPILOT_SECRETS_DIR", ".sandpilot/secrets"),
    workspaceImage: readEnv("SANDPILOT_WORKSPACE_IMAGE", "sandpilot-workspace:local"),
    apiHost: readEnv("API_HOST", "0.0.0.0"),
    apiPort: readPort("API_PORT", 4000),
    runnerHost: readEnv("RUNNER_HOST", "127.0.0.1"),
    runnerPort: readPort("RUNNER_PORT", 4001),
    runnerUrl: readEnv("RUNNER_URL", "http://localhost:4001"),
    publicApiUrl: readEnv("NEXT_PUBLIC_API_URL", "http://localhost:4000")
  };
};
