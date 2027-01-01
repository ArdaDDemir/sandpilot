import type { GitHubRepository } from "@sandpilot/shared";

export type OpenPullRequestInput = {
  base: string;
  body: string;
  draft: boolean;
  head: string;
  repository: GitHubRepository;
  title: string;
  token: string;
};

export type OpenPullRequestResult =
  | { existing: boolean; number: number; ok: true; url: string }
  | { message: string; ok: false };

export type OpenPullRequest = (
  input: OpenPullRequestInput
) => Promise<OpenPullRequestResult>;

const requestTimeoutMs = 15_000;

const pullRequestFrom = (value: unknown) => {
  const { html_url: url, number } = (value ?? {}) as {
    html_url?: unknown;
    number?: unknown;
  };

  return typeof url === "string" &&
    url.startsWith("https://github.com/") &&
    typeof number === "number"
    ? { number, url }
    : null;
};

const validationMessageFrom = (value: unknown) => {
  const { errors, message } = (value ?? {}) as {
    errors?: unknown;
    message?: unknown;
  };
  const details = Array.isArray(errors)
    ? errors.flatMap((error: { field?: unknown; message?: unknown } | null) => {
        if (typeof error?.message === "string") {
          return [error.message];
        }

        // GitHub reports a missing target branch as an invalid field without a message.
        return typeof error?.field === "string" ? [`Check the ${error.field} branch.`] : [];
      })
    : [];

  return details.join(" ") || (typeof message === "string" ? message : "");
};

/**
 * Runs in the API, so the workspace never sees the token. A branch that already has an
 * open pull request returns that one.
 */
export const openPullRequest = async (
  { base, body, draft, head, repository, title, token }: OpenPullRequestInput,
  fetchImpl: typeof fetch = fetch
): Promise<OpenPullRequestResult> => {
  const name = `${repository.owner}/${repository.name}`;
  const pullsUrl = `https://api.github.com/repos/${encodeURIComponent(
    repository.owner
  )}/${encodeURIComponent(repository.name)}/pulls`;
  const request = (url: string, init: RequestInit = {}) =>
    fetchImpl(url, {
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "Sandpilot"
      },
      signal: AbortSignal.timeout(requestTimeoutMs)
    });

  try {
    const response = await request(pullsUrl, {
      body: JSON.stringify({ base, body, draft, head, title }),
      method: "POST"
    });
    const payload: unknown = await response.json().catch(() => null);

    if (response.ok) {
      const created = pullRequestFrom(payload);

      return created
        ? { ...created, existing: false, ok: true }
        : { message: "GitHub returned an unexpected response.", ok: false };
    }

    if (response.status === 401) {
      return {
        message: "GitHub rejected the stored token. Reconnect GitHub under Providers.",
        ok: false
      };
    }

    if (response.status === 403 || response.status === 404) {
      return {
        message: `The GitHub token needs "Pull requests: write" access to ${name}.`,
        ok: false
      };
    }

    if (response.status === 422) {
      const query = new URLSearchParams({
        head: `${repository.owner}:${head}`,
        state: "open"
      });
      const open = await request(`${pullsUrl}?${query}`);
      const list: unknown = open.ok ? await open.json() : null;
      const existing = Array.isArray(list) ? pullRequestFrom(list[0]) : null;

      if (existing) {
        return { ...existing, existing: true, ok: true };
      }
    }

    return {
      message:
        validationMessageFrom(payload) || `GitHub answered with HTTP ${response.status}.`,
      ok: false
    };
  } catch {
    return {
      message: "GitHub could not be reached from the API service.",
      ok: false
    };
  }
};
