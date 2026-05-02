import type { FastifyInstance } from "fastify";
import type { RunnerHealthProxyResponse } from "@sandpilot/shared";
import { createAuthMiddleware } from "../auth/routes.js";
import type { AuthUserStore } from "../auth/types.js";
import type { RunnerClient } from "../runner/client.js";

type SystemRouteOptions = {
  authSecret: string;
  isProduction: boolean;
  runnerClient: RunnerClient;
  userStore: AuthUserStore;
};

export const registerSystemRoutes = async (
  server: FastifyInstance,
  options: SystemRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);

  server.get(
    "/system/runner-health",
    {
      preHandler: authenticate
    },
    async (_request, reply): Promise<RunnerHealthProxyResponse | undefined> => {
      const health = await options.runnerClient.getHealth();

      if ("error" in health) {
        _request.log.warn(
          {
            errorCode: health.error.code,
            rpc: "runner.health"
          },
          "runner health RPC failed"
        );

        reply.code(502).send({
          error: health.error
        });
        return undefined;
      }

      return {
        runner: health
      };
    }
  );
};
