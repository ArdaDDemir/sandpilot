import type {
  RunnerHealthResponse,
  RpcResult
} from "@sandpilot/shared";

export type RunnerClient = {
  getHealth(): Promise<RpcResult<RunnerHealthResponse>>;
};

export const createRunnerClient = (runnerUrl: string): RunnerClient => {
  const baseUrl = runnerUrl.replace(/\/+$/, "");

  const getHealth = async (): Promise<RpcResult<RunnerHealthResponse>> => {
    try {
      const response = await fetch(`${baseUrl}/health`, {
        headers: {
          Accept: "application/json"
        }
      });

      if (!response.ok) {
        return {
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: `Runner health returned HTTP ${response.status}`
          }
        };
      }

      const body = (await response.json()) as Partial<RunnerHealthResponse>;

      if (body.status !== "ok" || body.service !== "runner") {
        return {
          error: {
            code: "RUNNER_BAD_RESPONSE",
            message: "Runner returned an invalid health response"
          }
        };
      }

      return {
        status: "ok",
        service: "runner"
      };
    } catch (error) {
      return {
        error: {
          code: "RUNNER_UNAVAILABLE",
          message: error instanceof Error ? error.message : "Runner is unavailable"
        }
      };
    }
  };

  return {
    getHealth
  };
};
