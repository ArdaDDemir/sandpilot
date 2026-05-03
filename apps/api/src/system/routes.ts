import type { FastifyInstance } from "fastify";
import type {
  DiagnosticCheck,
  RunnerHealthProxyResponse,
  SystemDiagnosticsResponse
} from "@sandpilot/shared";
import type { RuntimeConfig } from "@sandpilot/config";
import { createAuthMiddleware } from "../auth/routes.js";
import type { AuthUserStore } from "../auth/types.js";
import type { RunnerClient } from "../runner/client.js";

export type ApiDiagnosticChecks = {
  checkDatabase?: () => Promise<void>;
  checkRedis?: () => Promise<void>;
};

type SystemRouteOptions = {
  authSecret: string;
  config: RuntimeConfig;
  diagnosticChecks?: ApiDiagnosticChecks;
  isProduction: boolean;
  runnerClient: RunnerClient;
  userStore: AuthUserStore;
};

const diagnostic = (
  id: string,
  label: string,
  status: DiagnosticCheck["status"],
  message: string,
  fix?: string
): DiagnosticCheck => ({
  fix,
  id,
  label,
  message,
  status
});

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

  server.get(
    "/system/diagnostics",
    {
      preHandler: authenticate
    },
    async (request): Promise<SystemDiagnosticsResponse> => {
      const checks: DiagnosticCheck[] = [
        diagnostic("api", "API service", "OK", "API service is responding.")
      ];

      if (options.diagnosticChecks?.checkDatabase) {
        try {
          await options.diagnosticChecks.checkDatabase();
          checks.push(
            diagnostic(
              "database",
              "Database",
              "OK",
              "Database connection is available."
            )
          );
        } catch (caught) {
          checks.push(
            diagnostic(
              "database",
              "Database",
              "ERROR",
              caught instanceof Error ? caught.message : "Database is unavailable.",
              "Start Postgres and run pnpm db:migrate."
            )
          );
        }
      } else {
        checks.push(
          diagnostic(
            "database",
            "Database",
            "WARNING",
            "Database check is not configured for this API process.",
            "Run the API with the normal Prisma-backed server entrypoint."
          )
        );
      }

      if (options.diagnosticChecks?.checkRedis) {
        try {
          await options.diagnosticChecks.checkRedis();
          checks.push(
            diagnostic("redis", "Redis", "OK", "Redis connection is available.")
          );
        } catch (caught) {
          checks.push(
            diagnostic(
              "redis",
              "Redis",
              "WARNING",
              caught instanceof Error ? caught.message : "Redis is unavailable.",
              "Start Redis with docker compose -f infra/docker-compose.yml up -d."
            )
          );
        }
      } else {
        checks.push(
          diagnostic(
            "redis",
            "Redis",
            "WARNING",
            "Redis check is not configured for this API process."
          )
        );
      }

      checks.push(
        diagnostic(
          "runner-url",
          "Runner URL",
          "OK",
          `API is configured to reach the runner at ${options.config.runnerUrl}.`
        ),
        diagnostic(
          "runner-port",
          "Runner port",
          "OK",
          `Runner port is configured as ${options.config.runnerPort}.`
        ),
        options.config.previewBaseDomain
          ? diagnostic(
              "preview",
              "Preview base",
              "OK",
              `Production preview base is configured for ${options.config.previewBaseDomain}.`
            )
          : diagnostic(
              "preview",
              "Preview base",
              "WARNING",
              "PREVIEW_BASE_DOMAIN is not set; local authenticated preview fallback is active.",
              "Set PREVIEW_BASE_DOMAIN for production-style preview hostnames."
            )
      );

      let runner: SystemDiagnosticsResponse["runner"] = null;
      const getDiagnostics = options.runnerClient.getDiagnostics;

      if (!getDiagnostics) {
        checks.push(
          diagnostic(
            "runner",
            "Runner service",
            "ERROR",
            "Runner diagnostics client is not configured.",
            "Run the API with RUNNER_URL pointing at the runner."
          )
        );
      } else {
        const runnerDiagnostics = await getDiagnostics();

        if ("error" in runnerDiagnostics) {
          request.log.warn(
            {
              errorCode: runnerDiagnostics.error.code,
              rpc: "runner.diagnostics"
            },
            "runner diagnostics RPC failed"
          );

          checks.push(
            diagnostic(
              "runner",
              "Runner service",
              "ERROR",
              runnerDiagnostics.error.message,
              [
                "Likely causes: runner service not started, RUNNER_URL is wrong, or RUNNER_PORT is occupied.",
                `Windows: Get-NetTCPConnection -LocalPort ${options.config.runnerPort} | Select-Object LocalAddress,LocalPort,State,OwningProcess`,
                "Windows: Stop-Process -Id <PID> -Force",
                `Unix: lsof -i :${options.config.runnerPort}`,
                "Unix: kill -9 <PID>"
              ].join("\n")
            )
          );
        } else {
          runner = runnerDiagnostics;
          checks.push(
            diagnostic(
              "runner",
              "Runner service",
              "OK",
              "Runner diagnostics RPC is reachable."
            )
          );
        }
      }

      return {
        checkedAt: new Date().toISOString(),
        checks,
        runner,
        service: "api"
      };
    }
  );
};
