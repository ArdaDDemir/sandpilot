export type RuntimeConfig = {
  authSecret: string;
  corsOrigin: string;
  databaseUrl: string;
  redisUrl: string;
  previewBaseDomain?: string | null;
  sandpilotSecretsDir: string;
  workspaceImage: string;
  apiPort: number;
  runnerPort: number;
  runnerUrl: string;
  publicApiUrl: string;
};

const readEnv = (name: string, fallback: string): string => {
  return process.env[name] ?? fallback;
};

const readPort = (name: string, fallback: number): number => {
  const value = Number.parseInt(process.env[name] ?? `${fallback}`, 10);
  return Number.isNaN(value) ? fallback : value;
};

export const getRuntimeConfig = (): RuntimeConfig => {
  return {
    authSecret: readEnv(
      "AUTH_SECRET",
      "dev-only-change-this-secret-before-running-sandpilot"
    ),
    corsOrigin: readEnv("CORS_ORIGIN", "http://localhost:3000"),
    databaseUrl: readEnv(
      "DATABASE_URL",
      "postgresql://sandpilot:sandpilot@localhost:5432/sandpilot?schema=public"
    ),
    redisUrl: readEnv("REDIS_URL", "redis://localhost:6379"),
    previewBaseDomain: readEnv("PREVIEW_BASE_DOMAIN", "").trim() || null,
    sandpilotSecretsDir: readEnv("SANDPILOT_SECRETS_DIR", ".sandpilot/secrets"),
    workspaceImage: readEnv("SANDPILOT_WORKSPACE_IMAGE", "sandpilot-workspace:local"),
    apiPort: readPort("API_PORT", 4000),
    runnerPort: readPort("RUNNER_PORT", 4001),
    runnerUrl: readEnv("RUNNER_URL", "http://localhost:4001"),
    publicApiUrl: readEnv("NEXT_PUBLIC_API_URL", "http://localhost:4000")
  };
};
