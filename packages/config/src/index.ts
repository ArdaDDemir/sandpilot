export type RuntimeConfig = {
  databaseUrl: string;
  redisUrl: string;
  apiPort: number;
  runnerPort: number;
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
    databaseUrl: readEnv(
      "DATABASE_URL",
      "postgresql://sandpilot:sandpilot@localhost:5432/sandpilot?schema=public"
    ),
    redisUrl: readEnv("REDIS_URL", "redis://localhost:6379"),
    apiPort: readPort("API_PORT", 4000),
    runnerPort: readPort("RUNNER_PORT", 4001),
    publicApiUrl: readEnv("NEXT_PUBLIC_API_URL", "http://localhost:4000")
  };
};
