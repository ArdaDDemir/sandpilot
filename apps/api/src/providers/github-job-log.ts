import type { GitHubRepository } from "@sandpilot/shared";
import {
  createGitHubRequest,
  githubMessages,
  isRateLimited,
  repositoryPathOf
} from "./github-request.js";

export type ReadJobLogInput = {
  jobId: number;
  repository: GitHubRepository;
  token: string;
};

export type ReadJobLogResult = { log: string; ok: true } | { message: string; ok: false };

export type ReadJobLog = (input: ReadJobLogInput) => Promise<ReadJobLogResult>;

const maxLines = 120;
const maxLength = 6_000;
// The error is near the end, and a log can have many megabytes.
const keptCharacters = 2_000_000;
const errorMarker = "##[error]";

const timestamp = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
// eslint-disable-next-line no-control-regex
const colors = /\u001B\[[\d;]*[A-Za-z]/g;

/** The lines up to the last error. Steps that clean up come after it. */
export const failureFrom = (log: string) => {
  const lines = log
    .split(/\r?\n/)
    .map((line) => line.replace(timestamp, "").replace(colors, "").trimEnd())
    .filter((line) => line && !/^##\[(?:debug|endgroup)\]/.test(line));
  const error = lines.map((line) => line.startsWith(errorMarker)).lastIndexOf(true);
  const end = error === -1 ? lines.length : error + 1;
  const text = lines
    .slice(Math.max(0, end - maxLines), end)
    .map((line) => line.replace(errorMarker, "Error: ").replace("##[group]", ""))
    .join("\n");

  // Starts with a whole line.
  return text.length > maxLength ? text.slice(-maxLength).replace(/^[^\n]*\n/, "") : text;
};

const readEnd = async (response: Response) => {
  const decoder = new TextDecoder();
  let text = "";

  for await (const chunk of response.body ?? []) {
    text += decoder.decode(chunk as Uint8Array, { stream: true });

    // Cutting at every chunk would copy everything each time.
    if (text.length > 2 * keptCharacters) {
      text = text.slice(-keptCharacters);
    }
  }

  return text.slice(-keptCharacters);
};

export const readJobLog = async (
  { jobId, repository, token }: ReadJobLogInput,
  fetchImpl: typeof fetch = fetch
): Promise<ReadJobLogResult> => {
  try {
    // GitHub redirects to a storage service, and fetch does not send the token there.
    const response = await createGitHubRequest(token, fetchImpl)(
      `${repositoryPathOf(repository)}/actions/jobs/${jobId}/logs`
    );

    if (response.ok) {
      return { log: failureFrom(await readEnd(response)), ok: true };
    }

    await response.body?.cancel();

    return {
      message:
        response.status === 401
          ? githubMessages.tokenRejected
          : isRateLimited(response)
            ? githubMessages.rateLimited
            : response.status === 403
              ? `The GitHub token needs "Actions: read" access to ${repository.owner}/${repository.name}.`
              : response.status === 404 || response.status === 410
                ? "GitHub has no log for this check."
                : `GitHub answered with HTTP ${response.status}.`,
      ok: false
    };
  } catch {
    return { message: githubMessages.unreachable, ok: false };
  }
};
