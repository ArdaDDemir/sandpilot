import type { FastifyReply } from "fastify";
import type { RpcErrorCode } from "@sandpilot/shared";

/** Everything else is a problem behind the API. */
const statusByCode: Partial<Record<RpcErrorCode, number>> = {
  AGENT_INPUT_NOT_SENT: 409,
  AGENT_QUESTION_CHANGED: 409,
  AGENT_QUESTION_OPEN: 409,
  AGENT_SESSION_ALREADY_RUNNING: 409,
  AGENT_SESSION_NOT_RUNNING: 409,
  INVALID_ALLOWED_HOSTS: 400,
  INVALID_FILE_PATH: 400,
  INVALID_GIT_INPUT: 400,
  WORKSPACE_NOT_LIMITED: 409,
  WORKSPACE_NOT_RUNNING: 409,
  WORKTREE_HAS_CHANGES: 409
};

export const sendRunnerError = (
  reply: FastifyReply,
  error: { code: RpcErrorCode; message: string }
) => {
  reply.code(statusByCode[error.code] ?? 502).send({ error });
};

export const sendRunnerNotConfigured = (reply: FastifyReply, operation: string) => {
  sendRunnerError(reply, {
    code: "RUNNER_UNAVAILABLE",
    message: `Runner ${operation} RPC is not configured`
  });
};
