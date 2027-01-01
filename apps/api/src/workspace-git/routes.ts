import type { SessionCookieOptions } from "../auth/session.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type {
  WorkspaceGitBranchesResponse,
  WorkspaceGitCommandResult,
  WorkspaceGitPushResponse,
  WorkspaceGitDiffResponse,
  WorkspaceGitStatusResponse,
  WorkspaceGitSwitchResponse,
  WorkspacePullRequestResponse
} from "@sandpilot/shared";
import {
  validateGitBranchName,
  validateGitCommitMessage,
  validateGitPathList,
  validateOptionalGitRef,
  validatePullRequestInput
} from "@sandpilot/shared";
import { recordAuditEvent } from "../audit-events/record.js";
import type { AuditEventStore } from "../audit-events/types.js";
import { createAuthMiddleware } from "../auth/routes.js";
import type { AuthUserStore } from "../auth/types.js";
import { githubAuthHeaderFor, githubTokenFor } from "../providers/github-auth-header.js";
import { openPullRequest, type OpenPullRequest } from "../providers/github-pull-request.js";
import type { ProviderAccountStore } from "../providers/types.js";
import type { RunnerClient } from "../runner/client.js";
import type { WorkspaceStore } from "../workspaces/types.js";

type WorkspaceGitRouteOptions = {
  auditEventStore?: AuditEventStore;
  authSecret: string;
  openPullRequest?: OpenPullRequest;
  sessionCookie: SessionCookieOptions;
  providerStore?: ProviderAccountStore;
  runnerClient: RunnerClient;
  userStore: AuthUserStore;
  workspaceStore: WorkspaceStore;
};

const currentUserId = (request: FastifyRequest, reply: FastifyReply) => {
  if (!request.currentUser) {
    reply.code(401).send({
      error: "Authentication required"
    });
    return null;
  }

  return request.currentUser.id;
};

const statusForRunnerError = (code: string) => {
  if (code === "INVALID_FILE_PATH") {
    return 400;
  }

  if (code === "INVALID_GIT_INPUT") {
    return 400;
  }

  if (code === "GIT_OPERATION_FAILED") {
    return 502;
  }

  return 502;
};

const sendRunnerError = (
  reply: FastifyReply,
  error: { code: string; message: string }
) => {
  reply.code(statusForRunnerError(error.code)).send({
    error
  });
};

const getOwnedWorkspaceContainer = async (
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
  options: WorkspaceGitRouteOptions
) => {
  const userId = currentUserId(request, reply);

  if (!userId) {
    return null;
  }

  const workspace = await options.workspaceStore.findForUser(
    userId,
    request.params.id
  );

  if (!workspace) {
    reply.code(404).send({
      error: "Workspace not found"
    });
    return null;
  }

  if (!workspace.containerId) {
    reply.code(409).send({
      error: "Workspace container has not been created"
    });
    return null;
  }

  return {
    containerId: workspace.containerId,
    userId,
    workspaceId: workspace.id
  };
};

const badRequest = (reply: FastifyReply, message: string) => {
  reply.code(400).send({
    error: {
      code: "INVALID_GIT_INPUT",
      message
    }
  });
};

const runnerNotConfigured = (reply: FastifyReply, operation: string) => {
  reply.code(502).send({
    error: {
      code: "RUNNER_UNAVAILABLE",
      message: `Runner workspace git ${operation} RPC is not configured`
    }
  });
};

export const registerWorkspaceGitRoutes = async (
  server: FastifyInstance,
  options: WorkspaceGitRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);

  server.get<{ Params: { id: string } }>(
    "/workspaces/:id/git/status",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceGitStatusResponse | undefined> => {
      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.getWorkspaceGitStatus) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace git status RPC is not configured"
          }
        });
        return undefined;
      }

      const result = await options.runnerClient.getWorkspaceGitStatus({
        containerId: workspace.containerId
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );

  server.get<{ Params: { id: string }; Querystring: { path?: string } }>(
    "/workspaces/:id/git/diff",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceGitDiffResponse | undefined> => {
      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.getWorkspaceGitDiff) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace git diff RPC is not configured"
          }
        });
        return undefined;
      }

      const result = await options.runnerClient.getWorkspaceGitDiff({
        containerId: workspace.containerId,
        path: request.query.path ?? null
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );

  server.get<{ Params: { id: string } }>(
    "/workspaces/:id/git/branches",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceGitBranchesResponse | undefined> => {
      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.getWorkspaceGitBranches) {
        runnerNotConfigured(reply, "branches");
        return undefined;
      }

      const result = await options.runnerClient.getWorkspaceGitBranches({
        containerId: workspace.containerId
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );

  server.post<{
    Params: { id: string };
    Body: { branch?: unknown; create?: unknown };
  }>(
    "/workspaces/:id/git/switch",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceGitSwitchResponse | undefined> => {
      const branch = validateGitBranchName(request.body?.branch);

      if (!branch.ok) {
        badRequest(reply, branch.error);
        return undefined;
      }

      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.switchWorkspaceGitBranch) {
        runnerNotConfigured(reply, "switch");
        return undefined;
      }

      const create = request.body?.create === true;
      const result = await options.runnerClient.switchWorkspaceGitBranch({
        branch: branch.branch,
        containerId: workspace.containerId,
        create
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      await recordAuditEvent(options.auditEventStore, request.log, {
        action: create ? "workspace.git_branch_created" : "workspace.git_branch_switched",
        metadata: {
          branch: result.branch
        },
        subjectId: workspace.workspaceId,
        subjectType: "workspace_git",
        userId: workspace.userId,
        workspaceId: workspace.workspaceId
      });

      return result;
    }
  );

  server.post<{ Params: { id: string }; Body: unknown }>(
    "/workspaces/:id/git/pull-request",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspacePullRequestResponse | undefined> => {
      const input = validatePullRequestInput(request.body);

      if (!input.ok) {
        badRequest(reply, input.error);
        return undefined;
      }

      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      const { getWorkspaceGitBranches, pushWorkspaceGit } = options.runnerClient;

      if (!getWorkspaceGitBranches || !pushWorkspaceGit) {
        runnerNotConfigured(reply, "pull request");
        return undefined;
      }

      const token = await githubTokenFor(options, workspace.userId);

      if (!token) {
        reply.code(409).send({
          error: "Connect GitHub under Providers before you open a pull request."
        });
        return undefined;
      }

      const branches = await getWorkspaceGitBranches({
        containerId: workspace.containerId
      });

      if ("error" in branches) {
        sendRunnerError(reply, branches.error);
        return undefined;
      }

      if (!branches.github) {
        badRequest(reply, "The origin remote is not a repository on github.com.");
        return undefined;
      }

      if (!branches.current || branches.current === input.base) {
        badRequest(
          reply,
          branches.current
            ? `The workspace is on ${input.base}, the target branch. Create a branch for your changes first.`
            : "No branch is checked out. Create a branch for your changes first."
        );
        return undefined;
      }

      const pushed = await pushWorkspaceGit({
        branch: branches.current,
        containerId: workspace.containerId,
        gitAuthHeader: await githubAuthHeaderFor(options, workspace.userId),
        remote: "origin"
      });

      if ("error" in pushed) {
        sendRunnerError(reply, pushed.error);
        return undefined;
      }

      const result = await (options.openPullRequest ?? openPullRequest)({
        base: input.base,
        body: input.body,
        draft: input.draft,
        head: branches.current,
        repository: branches.github,
        title: input.title,
        token
      });

      if (!result.ok) {
        reply.code(502).send({
          error: `The branch was pushed, but the pull request was not opened. ${result.message}`
        });
        return undefined;
      }

      await recordAuditEvent(options.auditEventStore, request.log, {
        action: result.existing
          ? "workspace.git_pushed"
          : "workspace.git_pull_request_opened",
        metadata: {
          branch: branches.current,
          pullRequest: result.number,
          remote: "origin"
        },
        subjectId: workspace.workspaceId,
        subjectType: "workspace_git",
        userId: workspace.userId,
        workspaceId: workspace.workspaceId
      });

      return {
        existing: result.existing,
        number: result.number,
        url: result.url
      };
    }
  );

  server.post<{ Params: { id: string }; Body: { paths?: unknown } }>(
    "/workspaces/:id/git/stage",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceGitCommandResult | undefined> => {
      const paths = validateGitPathList(request.body?.paths);

      if (!paths.ok) {
        badRequest(reply, paths.error);
        return undefined;
      }

      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.stageWorkspaceGit) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace git stage RPC is not configured"
          }
        });
        return undefined;
      }

      const result = await options.runnerClient.stageWorkspaceGit({
        containerId: workspace.containerId,
        paths: paths.paths
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "workspace.git_staged",
        metadata: {
          pathCount: paths.paths.length
        },
        subjectId: workspace.workspaceId,
        subjectType: "workspace_git",
        userId: workspace.userId,
        workspaceId: workspace.workspaceId
      });

      return result;
    }
  );

  server.post<{ Params: { id: string }; Body: { paths?: unknown } }>(
    "/workspaces/:id/git/unstage",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceGitCommandResult | undefined> => {
      const paths = validateGitPathList(request.body?.paths);

      if (!paths.ok) {
        badRequest(reply, paths.error);
        return undefined;
      }

      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.unstageWorkspaceGit) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace git unstage RPC is not configured"
          }
        });
        return undefined;
      }

      const result = await options.runnerClient.unstageWorkspaceGit({
        containerId: workspace.containerId,
        paths: paths.paths
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "workspace.git_unstaged",
        metadata: {
          pathCount: paths.paths.length
        },
        subjectId: workspace.workspaceId,
        subjectType: "workspace_git",
        userId: workspace.userId,
        workspaceId: workspace.workspaceId
      });

      return result;
    }
  );

  server.post<{ Params: { id: string }; Body: { message?: unknown } }>(
    "/workspaces/:id/git/commit",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceGitCommandResult | undefined> => {
      const message = validateGitCommitMessage(request.body?.message);

      if (!message.ok) {
        badRequest(reply, message.error);
        return undefined;
      }

      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.commitWorkspaceGit) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace git commit RPC is not configured"
          }
        });
        return undefined;
      }

      const result = await options.runnerClient.commitWorkspaceGit({
        containerId: workspace.containerId,
        message: message.message
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "workspace.git_committed",
        metadata: {
          messageLength: message.message.length
        },
        subjectId: workspace.workspaceId,
        subjectType: "workspace_git",
        userId: workspace.userId,
        workspaceId: workspace.workspaceId
      });

      return result;
    }
  );

  server.post<{
    Params: { id: string };
    Body: { remote?: unknown; branch?: unknown };
  }>(
    "/workspaces/:id/git/push",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceGitPushResponse | undefined> => {
      const remote = validateOptionalGitRef(request.body?.remote, "origin");

      if (!remote.ok) {
        badRequest(reply, remote.error);
        return undefined;
      }

      const branch =
        request.body?.branch === undefined ||
        request.body.branch === null ||
        request.body.branch === ""
          ? { ok: true as const, value: null }
          : validateOptionalGitRef(request.body.branch, "");

      if (!branch.ok) {
        badRequest(reply, branch.error);
        return undefined;
      }

      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.pushWorkspaceGit) {
        reply.code(502).send({
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: "Runner workspace git push RPC is not configured"
          }
        });
        return undefined;
      }

      const result = await options.runnerClient.pushWorkspaceGit({
        branch: branch.value,
        containerId: workspace.containerId,
        gitAuthHeader: await githubAuthHeaderFor(options, workspace.userId),
        remote: remote.value
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "workspace.git_pushed",
        metadata: {
          branch: result.branch,
          remote: result.remote
        },
        subjectId: workspace.workspaceId,
        subjectType: "workspace_git",
        userId: workspace.userId,
        workspaceId: workspace.workspaceId
      });

      return result;
    }
  );
};
