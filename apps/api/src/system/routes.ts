import type { SessionCookieOptions } from "../auth/session.js";
import type { FastifyInstance } from "fastify";
import type {
  DiagnosticCheck,
  RunnerHealthProxyResponse,
  SystemDiagnosticsResponse
} from "@sandpilot/shared";
import { isPublicAuthSecret, type RuntimeConfig } from "@sandpilot/config";
import { createAuthMiddleware } from "../auth/routes.js";
import type { AuthUserStore } from "../auth/types.js";
import type { RunnerClient } from "../runner/client.js";

export type ApiDiagnosticChecks = {
  checkDatabase?: () => Promise<void>;
};

type SystemRouteOptions = {
  authSecret: string;
  config: RuntimeConfig;
  diagnosticChecks?: ApiDiagnosticChecks;
  sessionCookie: SessionCookieOptions;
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

const hostnameFor = (value: string) => {
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
};

const coversHost = (domain: string, host: string) =>
  host === domain || host.endsWith(`.${domain}`);

/** Cookies ignore ports, but go to one hostname unless a domain is configured. */
const sharesSessionCookie = (
  left: string,
  right: string,
  cookieDomain: string | null | undefined
) =>
  cookieDomain
    ? coversHost(cookieDomain, left) && coversHost(cookieDomain, right)
    : left === right;

const portFromUrl = (value: string, fallbackPort: number) => {
  try {
    const url = new URL(value);
    return Number.parseInt(url.port || `${fallbackPort}`, 10);
  } catch {
    return Number.NaN;
  }
};

const configDiagnostics = (config: RuntimeConfig): DiagnosticCheck[] => {
  const checks: DiagnosticCheck[] = [];
  const authSecretIsWeak =
    isPublicAuthSecret(config.authSecret) || config.authSecret.length < 32;

  checks.push(
    authSecretIsWeak
      ? diagnostic(
          "auth-secret",
          "Auth secret",
          "ERROR",
          isPublicAuthSecret(config.authSecret)
            ? "AUTH_SECRET is still using a default value published in the repository."
            : "AUTH_SECRET is shorter than 32 characters.",
          "Set AUTH_SECRET to a long random value before relying on this install."
        )
      : diagnostic(
          "auth-secret",
          "Auth secret",
          "OK",
          "AUTH_SECRET is configured with a non-default value."
        )
  );

  checks.push(
    config.runnerHost === "0.0.0.0" || config.runnerHost === "::"
      ? diagnostic(
          "runner-host",
          "Runner bind host",
          "WARNING",
          `RUNNER_HOST (${config.runnerHost}) binds the runner on public interfaces.`,
          "Use RUNNER_HOST=127.0.0.1 for single-host installs, or a private interface for split API/runner deployments."
        )
      : diagnostic(
          "runner-host",
          "Runner bind host",
          "OK",
          `RUNNER_HOST is ${config.runnerHost ?? "127.0.0.1"}.`
        )
  );

  checks.push(
    portFromUrl(config.runnerUrl, config.runnerPort) !== config.runnerPort
      ? diagnostic(
          "runner-url-port",
          "Runner URL port",
          "ERROR",
          `RUNNER_URL (${config.runnerUrl}) does not match RUNNER_PORT (${config.runnerPort}).`,
          `Set RUNNER_URL=http://localhost:${config.runnerPort} for the default single-host alpha.`
        )
      : diagnostic(
          "runner-url-port",
          "Runner URL port",
          "OK",
          "RUNNER_URL and RUNNER_PORT are aligned."
        )
  );

  const publicApiHost = hostnameFor(config.publicApiUrl);
  const webHost = hostnameFor(config.corsOrigin);
  checks.push(
    publicApiHost && webHost && sharesSessionCookie(publicApiHost, webHost, config.cookieDomain)
      ? diagnostic(
          "api-cors-origin",
          "Dashboard and API hosts",
          "OK",
          "The browser will send the session cookie from the dashboard to the API."
        )
      : diagnostic(
          "api-cors-origin",
          "Dashboard and API hosts",
          "ERROR",
          `NEXT_PUBLIC_API_URL (${config.publicApiUrl}) and CORS_ORIGIN (${config.corsOrigin}) do not share the session cookie, so logging in will not work.`,
          "Use the same hostname for both, or set COOKIE_DOMAIN to their common parent domain. Do not mix localhost and 127.0.0.1."
        )
  );

  return checks;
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

      checks.push(
        ...configDiagnostics(options.config),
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
              "OK",
              "Previews are served through the authenticated API."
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
