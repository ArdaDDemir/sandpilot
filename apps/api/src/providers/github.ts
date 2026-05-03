export type GitHubAccount = {
  displayName: string;
  login: string;
};

export type GitHubVerificationResult =
  | {
      account: GitHubAccount;
      ok: true;
    }
  | {
      code: "GITHUB_TOKEN_INVALID" | "GITHUB_UNREACHABLE";
      message: string;
      ok: false;
    };

export const verifyGitHubToken = async (
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<GitHubVerificationResult> => {
  const trimmed = token.trim();

  if (trimmed.length < 20) {
    return {
      code: "GITHUB_TOKEN_INVALID",
      message: "GitHub token is missing or too short.",
      ok: false
    };
  }

  try {
    const response = await fetchImpl("https://api.github.com/user", {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${trimmed}`,
        "User-Agent": "Sandpilot"
      }
    });

    if (response.status === 401 || response.status === 403) {
      return {
        code: "GITHUB_TOKEN_INVALID",
        message: "GitHub rejected this token. Check that it is valid and active.",
        ok: false
      };
    }

    if (!response.ok) {
      return {
        code: "GITHUB_UNREACHABLE",
        message: `GitHub verification failed with HTTP ${response.status}.`,
        ok: false
      };
    }

    const body = (await response.json()) as {
      login?: unknown;
      name?: unknown;
    };

    if (typeof body.login !== "string" || !body.login) {
      return {
        code: "GITHUB_TOKEN_INVALID",
        message: "GitHub returned an invalid account response.",
        ok: false
      };
    }

    const name = typeof body.name === "string" && body.name ? body.name : body.login;

    return {
      account: {
        displayName: name,
        login: body.login
      },
      ok: true
    };
  } catch {
    return {
      code: "GITHUB_UNREACHABLE",
      message: "GitHub could not be reached from the API service.",
      ok: false
    };
  }
};
