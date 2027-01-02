import path from "node:path/posix";
import type { RpcError } from "@sandpilot/shared";

export const workspaceRoot = "/workspace";

type NormalizedWorkspacePath =
  | {
      containerPath: string;
      relativePath: string;
    }
  | {
      error: RpcError;
    };

const invalidPath = (): NormalizedWorkspacePath => ({
  error: {
    code: "INVALID_FILE_PATH",
    message: "File path must stay inside /workspace"
  }
});

export const normalizeWorkspacePath = (
  inputPath: string | null | undefined
): NormalizedWorkspacePath => {
  if (inputPath?.includes("\0")) {
    return invalidPath();
  }

  const rawPath = (inputPath ?? "").trim();
  const withoutRoot = rawPath.startsWith(`${workspaceRoot}/`)
    ? rawPath.slice(workspaceRoot.length + 1)
    : rawPath === workspaceRoot
      ? ""
      : rawPath;

  if (path.isAbsolute(withoutRoot)) {
    return invalidPath();
  }

  const normalized = path.normalize(withoutRoot || ".");

  if (
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../")
  ) {
    return invalidPath();
  }

  const relativePath = normalized === "." ? "" : normalized;
  const containerPath = relativePath
    ? path.join(workspaceRoot, relativePath)
    : workspaceRoot;

  if (containerPath !== workspaceRoot && !containerPath.startsWith(`${workspaceRoot}/`)) {
    return invalidPath();
  }

  return {
    containerPath,
    relativePath
  };
};
