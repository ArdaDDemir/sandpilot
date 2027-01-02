import assert from "node:assert/strict";
import test from "node:test";
import { validateGitBranchName, type AgentSessionCard } from "@sandpilot/shared";
import {
  branchFor,
  firstSession,
  folderOf,
  nameOf,
  sessionIn,
  stateOf,
  taskFrom,
  taskWithout
} from "./[id]/session-model";
import { hashFor, locationFrom } from "./[id]/workspace-location";

const session = (id: string, changes: Partial<AgentSessionCard> = {}): AgentSessionCard => ({
  accountId: null,
  activity: null,
  branchName: null,
  createdAt: "2026-12-01T10:00:00Z",
  endedAt: null,
  id,
  issueNumber: null,
  processId: null,
  provider: "CLAUDE",
  providerSessionId: null,
  startedAt: null,
  status: "STOPPED",
  title: null,
  updatedAt: "2026-12-01T10:00:00Z",
  workspaceId: "workspace",
  worktreePath: null,
  ...changes
});

const issue = {
  author: "sample-user",
  authorIsTrusted: true,
  body: "The list shows seconds.",
  comments: 0,
  labels: [],
  number: 12,
  title: "Show minutes, not seconds!",
  updatedAt: "2026-12-01T10:00:00Z",
  url: "https://github.com/example/repo/issues/12"
};

test("a session says what it does and where", () => {
  const states = [
    session("a", { activity: "ASKING", status: "RUNNING" }),
    session("a", { activity: "WAITING", status: "RUNNING" }),
    session("a", { activity: "WORKING", status: "RUNNING" }),
    session("a", { status: "RUNNING" }),
    session("a", { status: "STARTING" }),
    session("a", { status: "ERROR" }),
    session("a")
  ].map((item) => stateOf(item).label);

  assert.deepEqual(states, [
    "Has a question",
    "Waiting for you",
    "Working",
    "Working",
    "Starting",
    "Did not start",
    "Stopped"
  ]);
  assert.equal(nameOf(session("a")), "Claude Code session");
  assert.equal(nameOf(session("a", { title: "Show minutes" })), "Show minutes");
  assert.equal(
    folderOf(session("a", { worktreePath: "/workspace/.sandpilot/worktrees/fix-timer" })),
    "fix-timer"
  );
  assert.equal(folderOf(session("a")), null);
});

test("the session that runs comes first, in the workspace and in a folder", () => {
  const worktreePath = "/workspace/.sandpilot/worktrees/docs";
  const sessions = [
    session("newest"),
    session("docs-stopped", { worktreePath }),
    session("docs-running", { status: "RUNNING", worktreePath })
  ];

  assert.equal(firstSession(sessions)?.id, "docs-running");
  assert.equal(firstSession([session("only")])?.id, "only");
  assert.equal(firstSession([]), null);
  assert.equal(sessionIn(sessions, null)?.id, "newest");
  assert.equal(sessionIn(sessions, "docs")?.id, "docs-running");
  assert.equal(sessionIn(sessions, "other"), null);
});

test("a branch is named after the task or the issue", () => {
  assert.equal(branchFor("## Show minutes\n\nNot seconds", null, []), "show-minutes");
  assert.equal(branchFor("", null, ["main"]), "");
  assert.equal(branchFor("ignored", issue, []), "12-show-minutes-not-seconds");
  assert.equal(
    branchFor("Show minutes", null, ["show-minutes", "show-minutes-2"]),
    "show-minutes-3"
  );
  assert.equal(
    branchFor("Say in the README where the departures come from", null, []),
    "say-in-the-readme-where-the-departures"
  );
  assert.equal(branchFor("a".repeat(300), null, []), "a".repeat(40));
  assert.equal(branchFor("x", { number: 7, title: "分" }, []), "7");

  for (const task of ["Ödeme sayfasını düzelt", "..", "a".repeat(300)]) {
    const branch = branchFor(task, null, []);
    assert.equal(branch === "" || validateGitBranchName(branch).ok, true);
  }
});

test("the task of an issue has its text and its address", () => {
  assert.equal(
    taskFrom(issue),
    "Work on GitHub issue #12: Show minutes, not seconds!\n\nThe list shows seconds.\n\nhttps://github.com/example/repo/issues/12"
  );
  assert.equal(taskFrom({ ...issue, body: "" }).split("\n\n").length, 2);

  // What the user wrote around it stays, and edited text is not taken for their own.
  assert.equal(taskWithout(issue, `Be brief.\n\n${taskFrom(issue)}`), "Be brief.");
  assert.equal(taskWithout(issue, taskFrom(issue).replace("seconds.", "hours.")), null);
  assert.equal(taskWithout(issue, " \n"), "");
});

test("the address names the tab and the session", () => {
  assert.equal(hashFor("agent", "a1"), "#agent/a1");
  assert.equal(hashFor("agent", null), "#agent");
  assert.equal(hashFor("git", "a1"), "#git");
  assert.deepEqual(locationFrom("#agent/a1"), { sessionId: "a1", tab: "agent" });
  assert.deepEqual(locationFrom("#agent"), { sessionId: null, tab: "agent" });
  assert.deepEqual(locationFrom("#git/a1"), { sessionId: null, tab: "git" });
  assert.equal(locationFrom("#other"), null);
  assert.equal(locationFrom("#agent/%"), null);
  assert.equal(locationFrom(undefined), null);
});
