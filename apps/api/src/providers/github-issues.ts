import type { GitHubIssue, GitHubRepository } from "@sandpilot/shared";
import { createGitHubRequest, githubMessages, repositoryPathOf } from "./github-request.js";

export type ListIssuesInput = {
  page: number;
  /** Words or search terms of GitHub, or the number of an issue. */
  query: string;
  repository: GitHubRepository;
  /** Null without a GitHub account. Public repositories can still be read. */
  token: string | null;
};

export type ListIssuesResult =
  | { issues: GitHubIssue[]; nextPage: number | null; ok: true }
  | { message: string; ok: false };

export type ListIssues = (input: ListIssuesInput) => Promise<ListIssuesResult>;

const issuesPerPage = 30;
// Without a search, GitHub also lists pull requests, so a page can be empty after all.
const maxPagesPerRequest = 4;
// A prompt can have 20,000 characters, and the user may want to add something.
const maxBodyLength = 15_000;
const trustedAssociations = new Set(["COLLABORATOR", "MEMBER", "OWNER"]);

const issueFrom = (value: unknown, repository: GitHubRepository): GitHubIssue[] => {
  const issue = (value ?? {}) as Record<string, unknown>;
  const { body, html_url: url, number, title } = issue;
  const repositoryUrl = `https://github.com/${repository.owner}/${repository.name}/issues/`;

  if (
    issue.pull_request ||
    typeof number !== "number" ||
    typeof title !== "string" ||
    typeof url !== "string" ||
    !url.toLowerCase().startsWith(repositoryUrl.toLowerCase())
  ) {
    return [];
  }

  const text = typeof body === "string" ? body.replace(/\r\n?/g, "\n").trim() : "";
  const labels = Array.isArray(issue.labels) ? issue.labels : [];
  const author = (issue.user as { login?: unknown } | null)?.login;

  return [
    {
      author: typeof author === "string" ? author : null,
      authorIsTrusted: trustedAssociations.has(String(issue.author_association)),
      body:
        text.length > maxBodyLength
          ? `${text.slice(0, maxBodyLength)}\n\n(The rest of the issue was left out.)`
          : text,
      comments: typeof issue.comments === "number" ? issue.comments : 0,
      labels: labels.flatMap((label: { name?: unknown } | string | null) => {
        const name = typeof label === "string" ? label : label?.name;

        return typeof name === "string" ? [name] : [];
      }),
      number,
      title,
      updatedAt: typeof issue.updated_at === "string" ? issue.updated_at : "",
      url
    }
  ];
};

const pathFor = ({ page, query, repository }: ListIssuesInput) => {
  const number = /^#?(\d{1,10})$/.exec(query)?.[1];

  if (number) {
    return `${repositoryPathOf(repository)}/issues/${number}`;
  }

  const paging = { page: String(page), per_page: String(issuesPerPage), sort: "updated" };

  return query
    ? `/search/issues?${new URLSearchParams({
        ...paging,
        q: `${query} repo:${repository.owner}/${repository.name} is:issue is:open`
      })}`
    : `${repositoryPathOf(repository)}/issues?${new URLSearchParams({
        ...paging,
        state: "open"
      })}`;
};

const itemsFrom = (payload: unknown): unknown[] => {
  if (Array.isArray(payload)) {
    return payload;
  }

  const { items } = (payload ?? {}) as { items?: unknown };

  return Array.isArray(items) ? items : [payload];
};

const failureFor = (response: Response, { query, repository, token }: ListIssuesInput) => {
  const name = `${repository.owner}/${repository.name}`;

  if (response.status === 401) {
    return githubMessages.tokenRejected;
  }

  if (response.status === 429 || response.headers.get("x-ratelimit-remaining") === "0") {
    return token
      ? "GitHub allows no more requests for now. Try again in a few minutes."
      : "GitHub allows few requests without an account. Connect GitHub under Accounts.";
  }

  if (response.status === 410) {
    return `Issues are turned off in ${name}.`;
  }

  if ([403, 404].includes(response.status) || (response.status === 422 && !token)) {
    return token
      ? `The GitHub token needs "Issues: read" access to ${name}.`
      : `${name} was not found. Connect GitHub under Accounts to read a private repository.`;
  }

  return response.status === 422
    ? `GitHub does not understand this search: ${query}`
    : `GitHub answered with HTTP ${response.status}.`;
};

/** Open issues, the ones that changed last first. */
export const listIssues = async (
  input: ListIssuesInput,
  fetchImpl: typeof fetch = fetch
): Promise<ListIssuesResult> => {
  const request = createGitHubRequest(input.token, fetchImpl);
  const isNumber = /^#?\d{1,10}$/.test(input.query);

  try {
    for (let page = input.page; ; page += 1) {
      const response = await request(pathFor({ ...input, page }));

      if (isNumber && response.status === 404) {
        return { issues: [], nextPage: null, ok: true };
      }

      if (!response.ok) {
        return { message: failureFor(response, input), ok: false };
      }

      const issues = itemsFrom(await response.json()).flatMap((item) =>
        issueFrom(item, input.repository)
      );
      const hasNext = /rel="next"/.test(response.headers.get("link") ?? "");

      if (issues.length > 0 || !hasNext || page - input.page === maxPagesPerRequest - 1) {
        return { issues, nextPage: hasNext ? page + 1 : null, ok: true };
      }
    }
  } catch {
    return { message: githubMessages.unreachable, ok: false };
  }
};
