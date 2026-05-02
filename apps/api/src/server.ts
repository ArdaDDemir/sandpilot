import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import Fastify from "fastify";
import type { RuntimeConfig } from "@sandpilot/config";
import type { HealthResponse } from "@sandpilot/shared";
import { registerAuthRoutes } from "./auth/routes.js";
import type { AuthUserStore } from "./auth/types.js";

export type CreateApiServerOptions = {
  config: RuntimeConfig;
  userStore: AuthUserStore;
};

export const createApiServer = async ({
  config,
  userStore
}: CreateApiServerOptions) => {
  const server = Fastify({
    logger: true
  });

  await server.register(cors, {
    credentials: true,
    origin: config.corsOrigin
  });

  await server.register(cookie);

  server.get("/health", async (): Promise<HealthResponse> => {
    return {
      status: "ok",
      service: "api"
    };
  });

  await registerAuthRoutes(server, {
    authSecret: config.authSecret,
    isProduction: process.env.NODE_ENV === "production",
    userStore
  });

  return server;
};
