import { decryptProviderCredential } from "./credentials.js";
import type { ProviderAccountStore } from "./types.js";

/**
 * Git sends this header only to https://github.com/. The runner scopes it with
 * http.https://github.com/.extraheader, so other remotes never receive it.
 */
export const githubAuthHeaderFor = async (
  options: { authSecret: string; providerStore?: ProviderAccountStore },
  userId: string
) => {
  const credential = await options.providerStore?.getCredential?.(userId, "GITHUB");

  if (!credential || credential.storageMode !== "DB_ENCRYPTED") {
    return null;
  }

  let token: string;

  try {
    token = decryptProviderCredential(credential.encryptedBlob, options.authSecret);
  } catch {
    // AUTH_SECRET changed since the token was stored. Git then reports that the
    // remote needs authentication, and reconnecting GitHub fixes it.
    return null;
  }

  return `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
};
