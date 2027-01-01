import assert from "node:assert/strict";
import { test } from "node:test";
import { assertPreviewResponse, previewCookieHeader } from "./smoke-workspace.js";

test("workspace smoke keeps the authenticated session cookie for preview requests", () => {
  assert.equal(previewCookieHeader("sandpilot_session=abc; Path=/"), "sandpilot_session=abc");
  assert.equal(
    previewCookieHeader("sandpilot_session=abc; Path=/; HttpOnly, other=value; Path=/"),
    "sandpilot_session=abc; other=value"
  );
});

test("workspace smoke accepts the expected preview response", async () => {
  await assertPreviewResponse(
    new Response("sandpilot preview smoke\n", {
      status: 200
    }),
    "sandpilot preview smoke"
  );
});

test("workspace smoke rejects an unexpected preview response", async () => {
  await assert.rejects(
    () =>
      assertPreviewResponse(
        new Response("not the marker", {
          status: 200
        }),
        "sandpilot preview smoke"
      ),
    /Preview response did not include expected marker/
  );
});
