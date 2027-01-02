import type { SessionCookieOptions } from "../auth/session.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type {
  WorkspaceCheckLogResponse,
  WorkspaceGitBranchesResponse,
  WorkspaceGitCommandResult,
  WorkspaceGitPushResponse,
  WorkspaceGitDiffResponse,
  WorkspaceGitStatusResponse,
  WorkspaceGitSwitchResponse,
  WorkspaceIssuesResponse,
  WorkspacePullRequestResponse,
  WorkspacePullRequestStatusResponse,
  WorkspaceWorktreeRemoveResponse,
  WorkspaceWorktreesResponse
} from "@sandpilot/shared";
import {
  isWorktreeName,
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
import { listIssues, type ListIssues } from "../providers/github-issues.js";
import { readJobLog, type ReadJobLog } from "../providers/github-job-log.js";
import { openPullRequest, type OpenPullRequest } from "../providers/github-pull-request.js";
import {
  findPullRequest,
  type FindPullRequest
} from "../providers/github-pull-request-status.js";
import type { ProviderAccountStore } from "../providers/types.js";
import type { RunnerClient } from "../runner/client.js";
import { sendRunnerError, sendRunnerNotConfigured } from "../runner/runner-errors.js";
import type { WorkspaceStore } from "../workspaces/types.js";

type WorkspaceGitRouteOptions = {
  auditEventStore?: AuditEventStore;
  authSecret: string;
  findPullRequest?: FindPullRequest;
  listIssues?: ListIssues;
  openPullRequest?: OpenPullRequest;
  readJobLog?: ReadJobLog;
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

/** GET requests name the folder in the query, and the others in the body. */
const worktreeFrom = ({ body, query }: FastifyRequest<{ Params: { id: string } }>): unknown =>
  ({ ...(query as object), ...(body as object | null) } as { worktree?: unknown }).worktree ||
  null;

/** Returns the folder that Git runs in: the project folder, or the one of an agent. */
const getOwnedWorkspaceContainer = async (
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
  options: WorkspaceGitRouteOptions
) => {
  const userId = currentUserId(request, reply);

  if (!userId) {
    return null;
  }

  const worktree = worktreeFrom(request);

  if (worktree !== null && !isWorktreeName(worktree)) {
    badRequest(reply, "There is no such folder");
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
    folder: { containerId: workspace.containerId, worktree },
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

export const registerWorkspaceGitRoutes = async (
  server: FastifyInstance,
  options: WorkspaceGitRouteOptions
) => {
  const authenticate = createAuthMiddleware(options);

  const getBranch = async (
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) => {
    const workspace = await getOwnedWorkspaceContainer(request, reply, options);

    if (!workspace) {
      return null;
    }

    if (!options.runnerClient.getWorkspaceGitBranches) {
      sendRunnerNotConfigured(reply, "workspace git branches");
      return null;
    }

    const branches = await options.runnerClient.getWorkspaceGitBranches(workspace.folder);

    if ("error" in branches) {
      sendRunnerError(reply, branches.error);
      return null;
    }

    return {
      branch: branches.current,
      repository: branches.github,
      userId: workspace.userId
    };
  };

  const getGitHubRepository = async (
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) => {
    const found = await getBranch(request, reply);

    if (found && !found.repository) {
      badRequest(reply, "The origin remote is not a repository on github.com.");
    }

    return found?.repository ? { repository: found.repository, userId: found.userId } : null;
  };

  server.get<{ Params: { id: string }; Querystring: { worktree?: string } }>(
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
        sendRunnerNotConfigured(reply, "workspace git status");
        return undefined;
      }

      const result = await options.runnerClient.getWorkspaceGitStatus(workspace.folder);

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );

  server.get<{ Params: { id: string }; Querystring: { path?: string; worktree?: string } }>(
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
        sendRunnerNotConfigured(reply, "workspace git diff");
        return undefined;
      }

      const result = await options.runnerClient.getWorkspaceGitDiff({
        ...workspace.folder,
        path: request.query.path ?? null
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );

  server.get<{ Params: { id: string }; Querystring: { worktree?: string } }>(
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
        sendRunnerNotConfigured(reply, "workspace git branches");
        return undefined;
      }

      const result = await options.runnerClient.getWorkspaceGitBranches(workspace.folder);

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );

  server.get<{ Params: { id: string } }>(
    "/workspaces/:id/git/worktrees",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceWorktreesResponse | undefined> => {
      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.listWorkspaceWorktrees) {
        sendRunnerNotConfigured(reply, "workspace git worktrees");
        return undefined;
      }

      const result = await options.runnerClient.listWorkspaceWorktrees({
        containerId: workspace.folder.containerId
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      return result;
    }
  );

  // The branch of the folder stays. Changes that are not committed need force.
  server.delete<{
    Params: { id: string; name: string };
    Querystring: { force?: string };
  }>(
    "/workspaces/:id/git/worktrees/:name",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceWorktreeRemoveResponse | undefined> => {
      const { name } = request.params;
      const force = request.query.force === "true";

      if (!isWorktreeName(name)) {
        badRequest(reply, "There is no such folder");
        return undefined;
      }

      const workspace = await getOwnedWorkspaceContainer(request, reply, options);

      if (!workspace) {
        return undefined;
      }

      if (!options.runnerClient.removeWorkspaceWorktree) {
        sendRunnerNotConfigured(reply, "workspace git worktree");
        return undefined;
      }

      const result = await options.runnerClient.removeWorkspaceWorktree({
        containerId: workspace.folder.containerId,
        force,
        worktree: name
      });

      if ("error" in result) {
        sendRunnerError(reply, result.error);
        return undefined;
      }

      await recordAuditEvent(options.auditEventStore, request.log, {
        action: "workspace.git_worktree_removed",
        metadata: {
          folder: name
        },
        subjectId: workspace.workspaceId,
        subjectType: "workspace_git",
        userId: workspace.userId,
        workspaceId: workspace.workspaceId
      });

      return result;
    }
  );

  server.get<{
    Params: { id: string };
    Querystring: { page?: string; query?: string };
  }>(
    "/workspaces/:id/github/issues",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceIssuesResponse | undefined> => {
      const page = Number(request.query.page ?? 1);
      const query = request.query.query?.trim() ?? "";

      // GitHub accepts searches of up to 256 characters, and returns up to 1,000 results.
      if (!Number.isInteger(page) || page < 1 || page > 100 || query.length > 150) {
        badRequest(reply, "A search can have up to 150 characters");
        return undefined;
      }

      const found = await getGitHubRepository(request, reply);

      if (!found) {
        return undefined;
      }

      const result = await (options.listIssues ?? listIssues)({
        page,
        query,
        repository: found.repository,
        token: await githubTokenFor(options, found.userId)
      });

      if (!result.ok) {
        reply.code(502).send({
          error: result.message
        });
        return undefined;
      }

      return {
        issues: result.issues,
        nextPage: result.nextPage,
        repository: found.repository
      };
    }
  );

  server.get<{ Params: { id: string }; Querystring: { worktree?: string } }>(
    "/workspaces/:id/github/pull-request",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspacePullRequestStatusResponse | undefined> => {
      const found = await getBranch(request, reply);

      if (!found) {
        return undefined;
      }

      const token =
        found.repository && found.branch ? await githubTokenFor(options, found.userId) : null;

      if (!token || !found.branch || !found.repository) {
        return { pullRequest: null };
      }

      const result = await (options.findPullRequest ?? findPullRequest)({
        branch: found.branch,
        repository: found.repository,
        token
      });

      if (!result.ok) {
        reply.code(502).send({
          error: result.message
        });
        return undefined;
      }

      return { pullRequest: result.pullRequest };
    }
  );

  server.get<{ Params: { id: string; jobId: string } }>(
    "/workspaces/:id/github/jobs/:jobId/log",
    {
      preHandler: authenticate
    },
    async (request, reply): Promise<WorkspaceCheckLogResponse | undefined> => {
      if (!/^\d{1,15}$/.test(request.params.jobId)) {
        badRequest(reply, "There is no such check");
        return undefined;
      }

      const found = await getGitHubRepository(request, reply);

      if (!found) {
        return undefined;
      }

      const token = await githubTokenFor(options, found.userId);

      if (!token) {
        reply.code(409).send({
          error: "Connect GitHub under Accounts to read the log of a check."
        });
        return undefined;
      }

      const result = await (options.readJobLog ?? readJobLog)({
        jobId: Number(request.params.jobId),
        repository: found.repository,
        token
      });

      if (!result.ok) {
        reply.code(502).send({
          error: result.message
        });
        return undefined;
      }

      return { log: result.log };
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
        sendRunnerNotConfigured(reply, "workspace git switch");
        return undefined;
      }

      const create = request.body?.create === true;
      const result = await options.runnerClient.switchWorkspaceGitBranch({
        ...workspace.folder,
        branch: branch.branch,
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
        sendRunnerNotConfigured(reply, "workspace git pull request");
        return undefined;
      }

      const token = await githubTokenFor(options, workspace.userId);

      if (!token) {
        reply.code(409).send({
          error: "Connect GitHub under Accounts before you open a pull request."
        });
        return undefined;
      }

      const branches = await getWorkspaceGitBranches(workspace.folder);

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
        ...workspace.folder,
        branch: branches.current,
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
        sendRunnerNotConfigured(reply, "workspace git stage");
        return undefined;
      }

      const result = await options.runnerClient.stageWorkspaceGit({
        ...workspace.folder,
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
        sendRunnerNotConfigured(reply, "workspace git unstage");
        return undefined;
      }

      const result = await options.runnerClient.unstageWorkspaceGit({
        ...workspace.folder,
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
        sendRunnerNotConfigured(reply, "workspace git commit");
        return undefined;
      }

      const result = await options.runnerClient.commitWorkspaceGit({
        ...workspace.folder,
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
        sendRunnerNotConfigured(reply, "workspace git push");
        return undefined;
      }

      const result = await options.runnerClient.pushWorkspaceGit({
        ...workspace.folder,
        branch: branch.value,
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
