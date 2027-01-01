import assert from "node:assert/strict";
import test from "node:test";
import { signInStepFrom } from "./sign-in-step";

test("the sign-in page and code come from the output of the Codex CLI", () => {
  assert.deepEqual(
    signInStepFrom([
      "1. Open this link in your browser and sign in",
      "https://auth.openai.com/codex/device",
      "2. Enter this one-time code (expires in 15 minutes)",
      "ABCD-1EFGH"
    ]),
    { code: "ABCD-1EFGH", url: "https://auth.openai.com/codex/device" }
  );
});

test("other links and incomplete output are not offered", () => {
  assert.equal(signInStepFrom(["https://auth.openai.com/codex/device"]), null);
  assert.equal(signInStepFrom(["https://auth.openai.com.example.com/device ABCD-EFGH"]), null);
  assert.equal(signInStepFrom(["https://example.com/?u=auth.openai.com/ ABCD-EFGH"]), null);
});
