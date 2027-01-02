import assert from "node:assert/strict";
import { test } from "node:test";
import type { PreviewPortCard } from "@sandpilot/shared";
import { previewRowsFrom } from "./[id]/preview-model";

const preview = (internalPort: number, status: PreviewPortCard["status"] = "RUNNING") =>
  ({ id: `preview_${internalPort}`, internalPort, status }) as PreviewPortCard;

test("running servers and opened ports are one list", () => {
  const rows = previewRowsFrom(
    [
      { port: 5173, program: "vite", worktree: "fix-timer" },
      { port: 3000, program: "next-server", worktree: null }
    ],
    [preview(8000), preview(3000, "ERROR")]
  );

  assert.deepEqual(
    rows.map(({ isRunning, port, preview: opened, program }) => [
      port,
      isRunning,
      opened?.id ?? null,
      program
    ]),
    [
      [3000, true, "preview_3000", "next-server"],
      [5173, true, null, "vite"],
      [8000, false, "preview_8000", null]
    ]
  );
});

test("an image that cannot list its ports keeps the known state", () => {
  assert.deepEqual(
    previewRowsFrom(null, [preview(3000), preview(4000, "ERROR")]).map(
      ({ isRunning }) => isRunning
    ),
    [true, false]
  );
});
