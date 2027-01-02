import type {
  GitHubRepository,
  PullRequestCheck,
  PullRequestComment,
  PullRequestStatus,
  PullRequestThread
} from "@sandpilot/shared";
import {
  createGitHubRequest,
  githubMessages,
  isRateLimited,
  repositoryPathOf,
  trustedAssociations
} from "./github-request.js";

export type FindPullRequestInput = {
  branch: string;
  repository: GitHubRepository;
  token: string;
};

export type FindPullRequestResult =
  | { ok: true; pullRequest: PullRequestStatus | null }
  | { message: string; ok: false };

export type FindPullRequest = (input: FindPullRequestInput) => Promise<FindPullRequestResult>;

const maxBodyLength = 4_000;
const maxWorkflowRuns = 10;

// Only GraphQL tells which threads are resolved.
const comment = "url body isMinimized authorAssociation author { login }";
const pullRequestQuery = `query ($owner: String!, $name: String!, $branch: String!) {
  repository(owner: $owner, name: $name) {
    pullRequests(
      headRefName: $branch
      first: 20
      orderBy: { field: CREATED_AT, direction: DESC }
    ) {
      nodes {
        number title url state isDraft mergeable baseRefName headRefOid
        headRepositoryOwner { login }
        reviewThreads(first: 100) {
          nodes { id isResolved isOutdated path line comments(first: 20) { nodes { ${comment} } } }
        }
        reviews(last: 30) { nodes { id ${comment} } }
        comments(last: 30) { nodes { id ${comment} } }
      }
    }
  }
}`;

type Json = Record<string, unknown>;

const objectFrom = (value: unknown): Json =>
  value && typeof value === "object" ? (value as Json) : {};

const listFrom = (value: unknown): Json[] =>
  Array.isArray(value) ? value.map(objectFrom) : [];

const nodesOf = (value: unknown) => listFrom(objectFrom(value).nodes);

const textFrom = (value: unknown) => (typeof value === "string" ? value : "");

const linkFrom = (value: unknown) => (/^https:\/\//.test(textFrom(value)) ? textFrom(value) : null);

const gitHubLinkFrom = (value: unknown) => {
  const link = textFrom(value);

  return link.startsWith("https://github.com/") ? link : null;
};

const commentFrom = (value: Json): PullRequestComment[] => {
  // GitHub does not show HTML comments, so the user would send text without seeing it.
  const body = textFrom(value.body)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();

  return body && value.isMinimized !== true
    ? [
        {
          author: textFrom(objectFrom(value.author).login) || null,
          authorIsTrusted: trustedAssociations.has(textFrom(value.authorAssociation)),
          body:
            body.length > maxBodyLength
              ? `${body.slice(0, maxBodyLength)}\n(The rest of the comment was left out.)`
              : body
        }
      ]
    : [];
};

const threadsFrom = (pullRequest: Json): PullRequestThread[] => {
  const url = textFrom(pullRequest.url);

  return [
    ...nodesOf(pullRequest.reviewThreads)
      .filter(({ isResolved }) => isResolved !== true)
      .map((thread) => {
        const comments = nodesOf(thread.comments);

        return {
          comments: comments.flatMap(commentFrom),
          id: textFrom(thread.id),
          isOutdated: thread.isOutdated === true,
          line: typeof thread.line === "number" ? thread.line : null,
          path: textFrom(thread.path) || null,
          url: gitHubLinkFrom(comments[0]?.url) ?? url
        };
      }),
    ...[...nodesOf(pullRequest.reviews), ...nodesOf(pullRequest.comments)].map((item) => ({
      comments: commentFrom(item),
      id: textFrom(item.id),
      isOutdated: false,
      line: null,
      path: null,
      url: gitHubLinkFrom(item.url) ?? url
    }))
  ].filter(({ comments, id }) => id && comments.length > 0);
};

const stateOfConclusion = (status: unknown, conclusion: unknown): PullRequestCheck["state"] => {
  if (status !== "completed") {
    return "PENDING";
  }

  if (conclusion === "success" || conclusion === "neutral") {
    return "PASSED";
  }

  return conclusion === "skipped" || conclusion === "stale" ? "SKIPPED" : "FAILED";
};

const jobIdFrom = (url: unknown) => {
  const id = /^https:\/\/github\.com\/[^?#]+\/actions\/runs\/\d+\/job\/(\d{1,15})$/.exec(
    textFrom(url)
  )?.[1];

  return id ? Number(id) : null;
};

const checkFrom = (item: Json, url: unknown): PullRequestCheck[] => {
  const name = textFrom(item.name);

  return name
    ? [
        {
          jobId: jobIdFrom(url),
          name,
          state: stateOfConclusion(item.status, item.conclusion),
          url: linkFrom(url)
        }
      ]
    : [];
};

const checkFromStatus = ({ context, state, target_url: url }: Json): PullRequestCheck[] => {
  const name = textFrom(context);

  return name
    ? [
        {
          jobId: null,
          name,
          state: state === "success" ? "PASSED" : state === "pending" ? "PENDING" : "FAILED",
          url: linkFrom(url)
        }
      ]
    : [];
};

const hasMoreThan = (answer: Json | null, items: unknown[]) =>
  Number(answer?.total_count ?? 0) > items.length;

class GitHubError extends Error {}

/**
 * The newest pull request of the branch, and an open one before the others. Forks can have
 * a branch of the same name, so those are left out.
 */
export const findPullRequest = async (
  { branch, repository, token }: FindPullRequestInput,
  fetchImpl: typeof fetch = fetch
): Promise<FindPullRequestResult> => {
  const request = createGitHubRequest(token, fetchImpl);
  const name = `${repository.owner}/${repository.name}`;

  /** Returns null when the token may not read it. */
  const read = async (path: string, init?: RequestInit) => {
    const response = await request(path, init);

    if (response.status === 401) {
      throw new GitHubError(githubMessages.tokenRejected);
    }

    if (isRateLimited(response) && !response.ok) {
      throw new GitHubError(githubMessages.rateLimited);
    }

    if (response.status === 403 || response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new GitHubError(`GitHub answered with HTTP ${response.status}.`);
    }

    return objectFrom(await response.json());
  };

  /** Fine-grained tokens cannot read checks of private repositories, but jobs they can. */
  const readJobs = async (commit: string) => {
    const path = `${repositoryPathOf(repository)}/actions/runs`;
    const runs = await read(`${path}?head_sha=${commit}&per_page=${maxWorkflowRuns}`);

    if (!runs) {
      return null;
    }

    const jobs = await Promise.all(
      listFrom(runs.workflow_runs).map(({ id }) =>
        read(`${path}/${Number(id)}/jobs?per_page=100`)
      )
    );

    return {
      checks: jobs.flatMap((answer) =>
        listFrom(answer?.jobs).flatMap((job) => checkFrom(job, job.html_url))
      ),
      hasMore:
        hasMoreThan(runs, listFrom(runs.workflow_runs)) ||
        jobs.some((answer) => hasMoreThan(answer, listFrom(answer?.jobs)))
    };
  };

  const readChecks = async (commit: string) => {
    const path = `${repositoryPathOf(repository)}/commits/${commit}`;
    const [runs, statuses] = await Promise.all([
      read(`${path}/check-runs?per_page=100`),
      read(`${path}/status?per_page=100`)
    ]);
    const found = runs
      ? {
          checks: listFrom(runs.check_runs).flatMap((run) => checkFrom(run, run.details_url)),
          hasMore: hasMoreThan(runs, listFrom(runs.check_runs))
        }
      : await readJobs(commit);

    return {
      checks: [
        ...(found?.checks ?? []),
        ...listFrom(statuses?.statuses).flatMap(checkFromStatus)
      ],
      hasMoreChecks:
        found?.hasMore === true || hasMoreThan(statuses, listFrom(statuses?.statuses)),
      missingAccess: [
        ...(found ? [] : ["Actions: read"]),
        ...(statuses ? [] : ["Commit statuses: read"])
      ]
    };
  };

  try {
    const answer = await read("/graphql", {
      body: JSON.stringify({
        query: pullRequestQuery,
        variables: { branch, name: repository.name, owner: repository.owner }
      }),
      method: "POST"
    });
    const found = objectFrom(objectFrom(answer?.data).repository).pullRequests;

    if (!found) {
      throw new GitHubError(
        listFrom(answer?.errors).some(({ type }) => type === "RATE_LIMITED")
          ? githubMessages.rateLimited
          : `The GitHub token needs "Pull requests: read" access to ${name}.`
      );
    }

    const own = nodesOf(found).filter(
      ({ headRepositoryOwner }) =>
        textFrom(objectFrom(headRepositoryOwner).login).toLowerCase() ===
        repository.owner.toLowerCase()
    );
    const pullRequest = own.find(({ state }) => state === "OPEN") ?? own[0];

    if (!pullRequest) {
      return { ok: true, pullRequest: null };
    }

    const { headRefOid, number, state } = pullRequest;
    const url = gitHubLinkFrom(pullRequest.url);

    if (
      !url ||
      typeof number !== "number" ||
      (state !== "OPEN" && state !== "MERGED" && state !== "CLOSED") ||
      !/^[0-9a-f]{40,64}$/.test(textFrom(headRefOid))
    ) {
      throw new GitHubError(githubMessages.unexpected);
    }

    const isOpen = state === "OPEN";

    return {
      ok: true,
      pullRequest: {
        base: textFrom(pullRequest.baseRefName),
        // What is left on a finished pull request is no work for the agent.
        ...(isOpen
          ? await readChecks(textFrom(headRefOid))
          : { checks: [], hasMoreChecks: false, missingAccess: [] }),
        hasConflicts: isOpen && pullRequest.mergeable === "CONFLICTING",
        isDraft: pullRequest.isDraft === true,
        number,
        state,
        threads: isOpen ? threadsFrom(pullRequest) : [],
        title: textFrom(pullRequest.title),
        url
      }
    };
  } catch (error) {
    return {
      message: error instanceof GitHubError ? error.message : githubMessages.unreachable,
      ok: false
    };
  }
};
