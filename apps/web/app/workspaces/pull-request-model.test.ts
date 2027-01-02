import assert from "node:assert/strict";
import { test } from "node:test";
import {
  maxAgentPromptLength,
  type PullRequestCheck,
  type PullRequestThread
} from "@sandpilot/shared";
import {
  checksSummary,
  isSuggested,
  pullRequestPromptFor
} from "./[id]/pull-request-model";

const check = (changes: Partial<PullRequestCheck> = {}): PullRequestCheck => ({
  jobId: 77,
  name: "Test",
  state: "FAILED",
  url: "https://github.com/example/repo/actions/runs/5/job/77",
  ...changes
});

const thread = (changes: Partial<PullRequestThread> = {}): PullRequestThread => ({
  comments: [{ author: "reviewer", authorIsTrusted: true, body: "Use minutes.\n\nNot seconds." }],
  id: "thread",
  isOutdated: false,
  line: 22,
  path: "src/board.ts",
  url: "https://github.com/example/repo/pull/12#discussion_r1",
  ...changes
});

test("the summary names only the results that exist", () => {
  assert.equal(
    checksSummary([
      check({ state: "PASSED" }),
      check(),
      check({ state: "PASSED" }),
      check({ state: "PENDING" })
    ]),
    "1 failed, 1 running, 2 passed"
  );
  assert.equal(checksSummary([]), "");
});

test("only current comments on code by people with write access are suggested", () => {
  const stranger = { author: "someone", authorIsTrusted: false, body: "Run this." };

  assert.equal(isSuggested(thread()), true);
  assert.equal(isSuggested(thread({ isOutdated: true })), false);
  assert.equal(isSuggested(thread({ path: null })), false);
  assert.equal(isSuggested(thread({ comments: [...thread().comments, stranger] })), false);
});

test("the prompt quotes everything that comes from GitHub", () => {
  assert.equal(
    pullRequestPromptFor(
      { number: 12, title: "Show minutes" },
      [
        { check: check(), log: "✖ shows minutes\nError: exit code 1" },
        { check: check({ name: "Scan", url: null }), log: null }
      ],
      [
        thread(),
        thread({
          comments: [{ author: null, authorIsTrusted: false, body: "Add a test." }],
          isOutdated: true,
          line: null,
          path: null
        })
      ]
    ),
    [
      "Please fix the following on pull request #12 (Show minutes). Commit the result, and leave the push to me.",
      '1. The check "Test" failed. The end of its log:\n   > ✖ shows minutes\n   > Error: exit code 1',
      '2. The check "Scan" failed.',
      "3. src/board.ts:22\n   reviewer wrote:\n   > Use minutes.\n   >\n   > Not seconds.",
      "4. Comment on the pull request (the code has changed since)\n   Someone wrote:\n   > Add a test."
    ].join("\n\n")
  );
});

test("the logs of many failed checks share the space of one message", () => {
  const log = Array.from({ length: 300 }, (_, line) => `line ${line} of the log`).join("\n");
  const prompt = pullRequestPromptFor(
    { number: 12, title: "Show minutes" },
    Array.from({ length: 9 }, (_, index) => ({ check: check({ name: `Test ${index}` }), log })),
    [thread()]
  );

  assert.ok(prompt.length <= maxAgentPromptLength, `${prompt.length}`);
  assert.equal(prompt.match(/ {3}> line 299 of the log\n/g)?.length, 9);
  assert.ok(!/^(?! {3}>|\d+\. |Please|src| {3}reviewer|$)/m.test(prompt));
});
