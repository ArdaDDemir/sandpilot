import Fastify from "fastify";
import { getRuntimeConfig } from "@sandpilot/config";
import type { HealthResponse } from "@sandpilot/shared";

const config = getRuntimeConfig();

const server = Fastify({
  logger: true
});

server.get("/health", async (): Promise<HealthResponse> => {
  return {
    status: "ok",
    service: "runner"
  };
});

try {
  await server.listen({
    host: "0.0.0.0",
    port: config.runnerPort
  });
} catch (error) {
  server.log.error(error);
  process.exit(1);
}
