import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeWorkspacePath } from "./file-paths.js";

const assertNormalized = (value: string) => {
  const normalized = normalizeWorkspacePath(value);

  if ("error" in normalized) {
    throw new Error(`Expected normalized path for ${value}`);
  }

  return normalized;
};

test("workspace file path normalization keeps paths under /workspace", () => {
  assert.equal(assertNormalized("").containerPath, "/workspace");
  assert.equal(assertNormalized(".").containerPath, "/workspace");
  assert.equal(
    assertNormalized("src/index.ts").containerPath,
    "/workspace/src/index.ts"
  );
  assert.equal(
    assertNormalized("/workspace/src/index.ts").relativePath,
    "src/index.ts"
  );
});

test("workspace file path normalization rejects traversal and outside absolutes", () => {
  for (const value of [
    "../secret",
    "src/../../secret",
    "/etc/passwd",
    "/workspace/../secret",
    "bad\0path"
  ]) {
    assert.deepEqual(normalizeWorkspacePath(value), {
      error: {
        code: "INVALID_FILE_PATH",
        message: "File path must stay inside /workspace"
      }
    });
  }
});
