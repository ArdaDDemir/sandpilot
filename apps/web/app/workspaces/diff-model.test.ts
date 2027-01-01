import assert from "node:assert/strict";
import { test } from "node:test";
import { promptInputFor } from "./[id]/agent-input";
import {
  diffRowsFrom,
  isCommentOn,
  parseDiff,
  reviewPromptFor,
  type DiffComment
} from "./[id]/diff-model";

const diff = [
  "diff --git a/src/app.ts b/src/app.ts",
  "index 111..222 100644",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -10,4 +10,4 @@ function main() {",
  " const a = 1;",
  "--- old comment",
  "+++ new comment",
  " ",
  " return a;",
  "\\ No newline at end of file",
  "@@ -30 +30,2 @@",
  " last",
  "+added",
  "diff --git a/gone.txt b/gone.txt",
  "deleted file mode 100644",
  "--- a/gone.txt",
  "+++ /dev/null",
  "@@ -1 +0,0 @@",
  "-bye",
  "diff --git a/my file.txt b/my file.txt",
  "--- /dev/null",
  "+++ b/my file.txt\t",
  "@@ -0,0 +1 @@",
  "+hi",
  ""
].join("\n");

test("diff lines get the numbers of their file", () => {
  const lines = parseDiff(diff).filter((line) => line.line !== null);

  assert.deepEqual(
    lines.map(({ kind, line, path, text }) => `${path}:${line} ${kind} ${text}`),
    [
      "src/app.ts:10 context  const a = 1;",
      "src/app.ts:11 removed --- old comment",
      "src/app.ts:11 added +++ new comment",
      "src/app.ts:12 context  ",
      "src/app.ts:13 context  return a;",
      "src/app.ts:30 context  last",
      "src/app.ts:31 added +added",
      "gone.txt:1 removed -bye",
      "my file.txt:1 added +hi"
    ]
  );
  assert.equal(parseDiff(diff).length, diff.split("\n").length - 1);
});

test("each file gets one row with its name instead of the header of Git", () => {
  const rows = diffRowsFrom(
    parseDiff(
      [
        diff.trimEnd(),
        "diff --git a/old.ts b/new name.ts",
        "similarity index 100%",
        "rename from old.ts",
        "rename to new name.ts",
        "diff --git a/logo.png b/logo.png",
        "index 111..222 100644",
        "Binary files a/logo.png and b/logo.png differ"
      ].join("\n")
    )
  );

  assert.deepEqual(
    rows.flatMap((row) => (row.kind === "file" ? [[row.path, row.note]] : [])),
    [
      ["src/app.ts", null],
      ["gone.txt", "Deleted"],
      ["my file.txt", null],
      ["new name.ts", "Renamed"],
      ["logo.png", null]
    ]
  );
  assert.deepEqual(
    rows.flatMap((row) => (row.kind === "meta" ? [row.text] : [])),
    ["\\ No newline at end of file", "Binary files a/logo.png and b/logo.png differ"]
  );
});

test("quoted paths are readable", () => {
  const [, line] = parseDiff('+++ "b/a \\"b\\".txt"\n@@ -0,0 +1 @@\n+x').slice(1);

  assert.equal(line?.path, 'a "b".txt');
});

test("comments stay on their line and become one prompt", () => {
  const lines = parseDiff(diff);
  const added = lines.find((line) => line.text === "+added");
  const removed = lines.find((line) => line.text === "-bye");
  assert.ok(added && removed);

  const comment: DiffComment = {
    id: "1",
    kind: "added",
    line: 31,
    path: "src/app.ts",
    source: "added",
    text: "Rename this.\nIt is unclear. "
  };

  assert.equal(isCommentOn(comment, added), true);
  assert.equal(isCommentOn(comment, { ...added, text: "+other" }), false);
  assert.equal(isCommentOn(comment, { ...added, line: 32 }), false);
  assert.equal(
    reviewPromptFor([
      comment,
      { id: "2", kind: "removed", line: 1, path: "gone.txt", source: "bye", text: "Keep it" }
    ]),
    [
      "Please address these review comments on the uncommitted changes:",
      "",
      "1. src/app.ts:31",
      "   > added",
      "   Rename this.",
      "   It is unclear.",
      "",
      "2. gone.txt:1 (removed line)",
      "   > bye",
      "   Keep it"
    ].join("\n")
  );
});

test("a prompt with several lines is pasted and cannot press keys", () => {
  assert.equal(promptInputFor("one line", true), "one line");
  assert.equal(promptInputFor("a\r\nb\rc", false), "a\nb\nc");
  assert.equal(promptInputFor("a\nb", true), "\u001b[200~a\nb\u001b[201~");
  assert.equal(
    promptInputFor("a\n\u001b[201~\u0003\u009b201~\tb", true),
    "\u001b[200~a\n[201~201~\tb\u001b[201~"
  );
});
