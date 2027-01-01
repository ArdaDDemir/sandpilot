import { decryptProviderCredential } from "./credentials.js";
import type { ProviderAccountStore } from "./types.js";

type GitHubCredentialOptions = {
  authSecret: string;
  providerStore?: ProviderAccountStore;
};

export const githubTokenFor = async (
  options: GitHubCredentialOptions,
  userId: string
) => {
  const accounts = (await options.providerStore?.listForUser(userId)) ?? [];
  const account = accounts.find(
    ({ provider, status }) => provider === "GITHUB" && status === "CONNECTED"
  );
  const credential =
    account && (await options.providerStore?.getCredential(userId, account.id));

  if (!credential || credential.storageMode !== "DB_ENCRYPTED") {
    return null;
  }

  try {
    return decryptProviderCredential(credential.encryptedBlob, options.authSecret);
  } catch {
    // AUTH_SECRET changed since the token was stored. Git then reports that the
    // remote needs authentication, and reconnecting GitHub fixes it.
    return null;
  }
};

/**
 * Git sends this header only to https://github.com/. The runner scopes it with
 * http.https://github.com/.extraheader, so other remotes never receive it.
 */
export const githubAuthHeaderFor = async (
  options: GitHubCredentialOptions,
  userId: string
) => {
  const token = await githubTokenFor(options, userId);

  return token
    ? `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`
    : null;
};
