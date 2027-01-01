import { createHash } from "node:crypto";
import path from "node:path";

type SecretPathResolverOptions = {
  secretsRoot: string;
};

const providerSegments = new Set(["codex", "claude", "opencode", "github"]);

const hashPathSegment = (value: string) => {
  return createHash("sha256").update(value).digest("hex");
};

const assertInsideRoot = (root: string, candidate: string) => {
  const relative = path.relative(root, candidate);

  if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
    return;
  }

  throw new Error("Secret path resolved outside of the configured secrets root");
};

export const createSecretPathResolver = ({ secretsRoot }: SecretPathResolverOptions) => {
  const root = path.resolve(secretsRoot);

  return {
    root,
    /** Without an account, this is the directory from before there could be several. */
    codexDir(userId: string, accountId: string | null) {
      return accountId === null
        ? this.providerDir(userId, "codex")
        : path.resolve(
            root,
            "users",
            hashPathSegment(userId),
            "codex-accounts",
            hashPathSegment(accountId)
          );
    },
    providerDir(userId: string, provider: string) {
      const normalizedProvider = provider.toLowerCase();

      if (!providerSegments.has(normalizedProvider)) {
        throw new Error("Unsupported provider secret directory");
      }

      const userSegment = hashPathSegment(userId);
      const providerDir = path.resolve(root, "users", userSegment, normalizedProvider);
      assertInsideRoot(root, providerDir);

      return providerDir;
    }
  };
};
