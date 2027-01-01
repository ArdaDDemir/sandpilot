import type { GitHubRepository } from "@sandpilot/shared";

const requestTimeoutMs = 15_000;

/** The token is only used here in the API, so a workspace never sees it. */
export const createGitHubRequest =
  (token: string | null, fetchImpl: typeof fetch) =>
  (path: string, init: RequestInit = {}) =>
    fetchImpl(`https://api.github.com${path}`, {
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        "Content-Type": "application/json",
        "User-Agent": "Sandpilot"
      },
      signal: AbortSignal.timeout(requestTimeoutMs)
    });

export const repositoryPathOf = ({ name, owner }: GitHubRepository) =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

export const githubMessages = {
  tokenRejected: "GitHub rejected the stored token. Reconnect GitHub under Accounts.",
  unexpected: "GitHub returned an unexpected response.",
  unreachable: "GitHub could not be reached from the API service."
};
