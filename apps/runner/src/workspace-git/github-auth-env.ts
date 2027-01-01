/**
 * Passes the GitHub credential to a single Git process through its environment.
 * It is scoped to https://github.com/ and never written to the workspace.
 */
export const githubAuthEnv = (gitAuthHeader?: string | null): string[] =>
  gitAuthHeader
    ? [
        "GIT_CONFIG_COUNT=1",
        "GIT_CONFIG_KEY_0=http.https://github.com/.extraheader",
        `GIT_CONFIG_VALUE_0=${gitAuthHeader}`
      ]
    : [];
