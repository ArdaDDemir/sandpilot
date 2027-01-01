import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createWorkspaceGitService,
  parseGitBranchRefs,
  parseGitStatusPorcelain,
  parseGitWorktrees,
  sanitizeGitOutput,
  type DockerWorkspaceGitClient
} from "./git-service.js";
import {
  addWorktreeScript,
  buildGitCommitArgs,
  buildGitPushArgs,
  buildGitStageArgs,
  buildGitSwitchArgs,
  buildGitUnstageArgs,
  buildGitCurrentBranchArgs,
  removeWorktreeScript
} from "./docker-git-client.js";
import { parseGitHubRemote, validateGitBranchName } from "@sandpilot/shared";

const unused = async (): Promise<never> => {
  throw new Error("not used");
};

const unusedClient: DockerWorkspaceGitClient = {
  addWorktree: unused,
  branches: unused,
  commit: unused,
  currentBranch: unused,
  diff: unused,
  push: unused,
  remoteUrl: unused,
  removeWorktree: unused,
  stage: unused,
  status: unused,
  switchBranch: unused,
  unstage: unused,
  worktrees: unused
};

const inContainer = { containerId: "container_1" };
const target = { ...inContainer, workingDir: "/workspace" };

test("git status parser returns staged and unstaged file state", () => {
  assert.deepEqual(
    parseGitStatusPorcelain(" M README.md\0A  src/new.ts\0?? scratch.txt\0MM src/both.ts\0"),
    [
      {
        path: "README.md",
        status: "modified",
        staged: false,
        unstaged: true
      },
      {
        path: "src/new.ts",
        status: "added",
        staged: true,
        unstaged: false
      },
      {
        path: "scratch.txt",
        status: "untracked",
        staged: false,
        unstaged: true
      },
      {
        path: "src/both.ts",
        status: "modified",
        staged: true,
        unstaged: true
      }
    ]
  );
});

test("git status parser keeps unusual file names intact and skips rename sources", () => {
  assert.deepEqual(
    parseGitStatusPorcelain("?? şu dosya.txt\0R  new name.ts\0old -> name.ts\0 M last.ts\0").map(
      ({ originalPath, path, status }) => [path, status, originalPath]
    ),
    [
      ["şu dosya.txt", "untracked", undefined],
      ["new name.ts", "renamed", "old -> name.ts"],
      ["last.ts", "modified", undefined]
    ]
  );
});

test("git output shows GitHub instead of the address of the gateway", () => {
  assert.equal(
    sanitizeGitOutput("To http://127.0.0.1:47800/grant/a-B_9/octocat/app.git"),
    "To https://github.com/octocat/app.git"
  );
});

test("workspace git service reads status and diff through docker client", async () => {
  const calls: unknown[] = [];
  const client: DockerWorkspaceGitClient = {
    ...unusedClient,
    async diff(input) {
      calls.push(input);
      return "diff --git a/README.md b/README.md\n";
    },
    async status() {
      return " M README.md\0";
    }
  };
  const service = createWorkspaceGitService({ dockerClient: client });

  assert.deepEqual(await service.status(inContainer), {
    files: [
      {
        path: "README.md",
        status: "modified",
        staged: false,
        unstaged: true
      }
    ]
  });
  assert.deepEqual(await service.diff(inContainer, "README.md"), {
    diff: "diff --git a/README.md b/README.md\n",
    path: "README.md"
  });
  assert.deepEqual(calls, [
    {
      containerId: "container_1",
      path: "README.md",
      workingDir: "/workspace"
    }
  ]);
});

test("workspace git service rejects dangerous diff paths before docker calls", async () => {
  let called = false;
  const client: DockerWorkspaceGitClient = {
    ...unusedClient,
    async diff() {
      called = true;
      return "";
    },
    async status() {
      return "";
    }
  };
  const service = createWorkspaceGitService({ dockerClient: client });

  assert.deepEqual(await service.diff(inContainer, "../secret"), {
    error: {
      code: "INVALID_FILE_PATH",
      message: "File path must stay inside /workspace"
    }
  });
  assert.equal(called, false);
});

test("workspace git service stages and unstages normalized paths", async () => {
  const calls: unknown[] = [];
  const result = {
    exitCode: 0,
    stdout: "",
    stderr: ""
  };
  const client: DockerWorkspaceGitClient = {
    ...unusedClient,
    async stage(input) {
      calls.push(["stage", input]);
      return result;
    },
    async unstage(input) {
      calls.push(["unstage", input]);
      return result;
    }
  };
  const service = createWorkspaceGitService({ dockerClient: client });

  assert.deepEqual(await service.stage(inContainer, ["./README.md"]), result);
  assert.deepEqual(await service.unstage(inContainer, ["/workspace/src/app.ts"]), result);
  assert.deepEqual(calls, [
    [
      "stage",
      {
        ...target,
        paths: ["README.md"]
      }
    ],
    [
      "unstage",
      {
        ...target,
        paths: ["src/app.ts"]
      }
    ]
  ]);
});

test("workspace git service rejects dangerous stage paths before docker calls", async () => {
  let called = false;
  const client: DockerWorkspaceGitClient = {
    ...unusedClient,
    async stage() {
      called = true;
      return {
        exitCode: 0,
        stdout: "",
        stderr: ""
      };
    }
  };
  const service = createWorkspaceGitService({ dockerClient: client });

  assert.deepEqual(await service.stage(inContainer, ["../secret"]), {
    error: {
      code: "INVALID_FILE_PATH",
      message: "File path must stay inside /workspace"
    }
  });
  assert.equal(called, false);
});

test("workspace git service validates commit messages", async () => {
  const service = createWorkspaceGitService({
    dockerClient: {
      ...unusedClient,
    }
  });

  assert.deepEqual(await service.commit(inContainer, "  "), {
    error: {
      code: "INVALID_GIT_INPUT",
      message: "Commit message must be between 1 and 500 characters"
    }
  });
});

test("workspace git service defaults push branch from current branch", async () => {
  const calls: unknown[] = [];
  const result = {
    exitCode: 0,
    stdout: "pushed",
    stderr: ""
  };
  const service = createWorkspaceGitService({
    dockerClient: {
      ...unusedClient,
      async currentBranch(input) {
        calls.push(["currentBranch", input]);
        return "main\n";
      },
      async push(input) {
        calls.push(["push", input]);
        return result;
      }
    }
  });

  assert.deepEqual(await service.push(inContainer), {
    ...result,
    remote: "origin",
    branch: "main"
  });
  assert.deepEqual(calls, [
    [
      "currentBranch",
      {
        ...target
      }
    ],
    [
      "push",
      {
        ...target,
        gitAuthHeader: null,
        remote: "origin",
        branch: "main"
      }
    ]
  ]);
});

test("workspace git service reports missing git identity clearly", async () => {
  const service = createWorkspaceGitService({
    dockerClient: {
      ...unusedClient,
      async commit() {
        throw new Error("Author identity unknown\nunable to auto-detect email address");
      }
    }
  });

  assert.deepEqual(await service.commit(inContainer, "initial"), {
    error: {
      code: "GIT_OPERATION_FAILED",
      message:
        "Git user.name and user.email are not configured. Configure them inside the workspace before committing."
    }
  });
});

test("git docker argument builders use argv arrays", () => {
  assert.deepEqual(buildGitStageArgs(["README.md"]), ["add", "--", "README.md"]);
  assert.deepEqual(buildGitUnstageArgs(["README.md"]), [
    "restore",
    "--staged",
    "--",
    "README.md"
  ]);
  assert.deepEqual(buildGitCommitArgs("hello world"), ["commit", "-m", "hello world"]);
  assert.deepEqual(buildGitPushArgs("origin", "main"), ["push", "origin", "main"]);
  assert.deepEqual(buildGitCurrentBranchArgs(), ["branch", "--show-current"]);
});

test("git output sanitizer redacts URL credentials", () => {
  assert.equal(
    sanitizeGitOutput("fatal: https://user:secret@example.com/repo.git failed"),
    "fatal: https://[redacted]@example.com/repo.git failed"
  );
});

test("branch list merges local and remote names", () => {
  assert.deepEqual(
    parseGitBranchRefs(
      [
        "refs/heads/main",
        "refs/heads/origin/odd",
        "refs/remotes/origin/HEAD",
        "refs/remotes/origin/main",
        "refs/remotes/origin/feat/login",
        ""
      ].join("\n")
    ),
    ["main", "origin/odd", "feat/login"]
  );
});

test("GitHub remotes are recognised without keeping credentials", () => {
  const repository = { name: "my.repo", owner: "example" };

  for (const remote of [
    "https://github.com/example/my.repo.git",
    "https://github.com/example/my.repo/",
    "https://user:password@github.com/example/my.repo",
    "git@github.com:example/my.repo.git",
    "ssh://git@github.com/example/my.repo.git"
  ]) {
    assert.deepEqual(parseGitHubRemote(remote), repository, remote);
  }

  for (const remote of [
    "https://gitlab.com/example/repo.git",
    "https://github.com.example.org/example/repo",
    "https://example.org/github.com/example/repo",
    "https://example.org/@github.com/example/repo",
    "https://github.com/example/..",
    "https://github.com/example/repo/extra"
  ]) {
    assert.equal(parseGitHubRemote(remote), null, remote);
  }
});

test("branch names that Git refuses are rejected early", () => {
  for (const name of ["feat/login", "fix-1.2", "a_b"]) {
    assert.deepEqual(validateGitBranchName(name), { branch: name, ok: true });
  }

  for (const name of [
    "",
    "-c",
    "HEAD",
    "a..b",
    "a b",
    "/a",
    "a/",
    "a//b",
    ".a",
    "a/.b",
    "a.",
    "a.lock",
    "a\nb",
    "a;b",
    null
  ]) {
    assert.equal(validateGitBranchName(name).ok, false, String(name));
  }
});

test("workspace git service lists and switches branches", async () => {
  const switched: unknown[] = [];
  const service = createWorkspaceGitService({
    dockerClient: {
      ...unusedClient,
      async branches() {
        return "refs/heads/main\n";
      },
      async currentBranch() {
        return "main\n";
      },
      async remoteUrl({ remote }) {
        assert.equal(remote, "origin");
        return "https://user:password@github.com/example/repo.git";
      },
      async switchBranch(input) {
        switched.push(input);
        return { exitCode: 0, stderr: "Switched to a new branch", stdout: "" };
      }
    }
  });

  assert.deepEqual(await service.branches(inContainer), {
    branches: ["main"],
    current: "main",
    github: { name: "repo", owner: "example" }
  });
  assert.equal("error" in (await service.switchBranch(inContainer, "--detach", false)), true);
  assert.deepEqual(switched, []);
  assert.deepEqual(await service.switchBranch(inContainer, " feat/a ", true), {
    branch: "feat/a",
    exitCode: 0,
    stderr: "Switched to a new branch",
    stdout: ""
  });
  assert.deepEqual(switched, [
    {
      branch: "feat/a",
      containerId: "container_1",
      create: true,
      workingDir: "/workspace"
    }
  ]);
  assert.deepEqual(buildGitSwitchArgs("feat/a", true), ["switch", "--create", "feat/a"]);
  assert.deepEqual(buildGitSwitchArgs("main", false), ["switch", "main"]);
});

const worktreeList = [
  "worktree /workspace\0HEAD 1111\0branch refs/heads/main\0\0",
  "worktree /workspace/.sandpilot/worktrees/fix-list\0HEAD 1111\0branch refs/heads/fix/list\0\0",
  "worktree /workspace/.sandpilot/worktrees/gone\0HEAD 1111\0branch refs/heads/gone\0prunable gitdir file points to non-existent location\0\0",
  "worktree /tmp/other\0HEAD 1111\0detached\0\0"
].join("");

test("workspace git service lists the folders of agents", async () => {
  assert.deepEqual(parseGitWorktrees(worktreeList), [
    { branch: "main", path: "/workspace" },
    { branch: "fix/list", path: "/workspace/.sandpilot/worktrees/fix-list" },
    { branch: null, path: "/tmp/other" }
  ]);

  const service = createWorkspaceGitService({
    dockerClient: {
      ...unusedClient,
      async worktrees(input) {
        assert.deepEqual(input, target);
        return worktreeList;
      }
    }
  });

  assert.deepEqual(await service.worktrees("container_1"), {
    current: "main",
    worktrees: [{ branch: "fix/list", name: "fix-list" }]
  });
});

test("workspace git service works in the folder of an agent, and in no other", async () => {
  const folders: string[] = [];
  const service = createWorkspaceGitService({
    dockerClient: {
      ...unusedClient,
      async status({ workingDir }) {
        folders.push(workingDir);
        return "";
      }
    }
  });

  await service.status({ ...inContainer, worktree: "fix-list" });
  assert.deepEqual(folders, ["/workspace/.sandpilot/worktrees/fix-list"]);

  for (const worktree of ["..", "../..", "a/b", "A", "-a", "a-", ".git", "a".repeat(61)]) {
    assert.deepEqual(await service.status({ ...inContainer, worktree }), {
      error: { code: "INVALID_GIT_INPUT", message: "There is no such folder" }
    });
  }

  assert.equal(folders.length, 1);
});

test("workspace git service gives a branch its own folder", async () => {
  const added: unknown[] = [];
  const service = createWorkspaceGitService({
    dockerClient: {
      ...unusedClient,
      async addWorktree({ branch, path }) {
        if (path.endsWith("/taken")) {
          throw new Error(`fatal: '${path}' already exists`);
        }

        if (branch === "broken") {
          throw new Error("no commit to start from");
        }

        added.push([branch, path]);
      },
      worktrees: async () => worktreeList
    }
  });
  const add = (branch: string, name?: string) =>
    service.addWorktree({ branch, containerId: "container_1", name });

  assert.deepEqual(await add("fix/list"), {
    branch: "fix/list",
    created: false,
    name: "fix-list"
  });
  assert.deepEqual(added, []);

  // Another branch with the same short name gets a number.
  assert.deepEqual(await add("fix-list"), {
    branch: "fix-list",
    created: true,
    name: "fix-list-2"
  });
  assert.deepEqual(await add("taken"), { branch: "taken", created: true, name: "taken-2" });
  // A folder that was removed comes back in the same place.
  assert.deepEqual(await add("feat/Login", "old-place"), {
    branch: "feat/Login",
    created: true,
    name: "old-place"
  });
  assert.deepEqual(added, [
    ["fix-list", "/workspace/.sandpilot/worktrees/fix-list-2"],
    ["taken", "/workspace/.sandpilot/worktrees/taken-2"],
    ["feat/Login", "/workspace/.sandpilot/worktrees/old-place"]
  ]);

  for (const [branch, name, message] of [
    ["main", undefined, /^The project folder is on main\./],
    ["fix/list", "other", /^fix\/list is open in another folder\./],
    ["broken", undefined, /^This repository has no commit yet\./],
    ["--force", undefined, /^Use letters/],
    ["ok", "../x", /^There is no such folder/]
  ] as const) {
    const result = await add(branch, name);

    assert.ok("error" in result, branch);
    assert.match(result.error.message, message);
  }
});

test("workspace git service asks before it removes a folder with changes", async () => {
  const removed: unknown[] = [];
  const service = createWorkspaceGitService({
    dockerClient: {
      ...unusedClient,
      async removeWorktree({ force, path }) {
        if (!force) {
          throw new Error(
            `fatal: '${path}' contains modified or untracked files, use --force to delete it`
          );
        }

        removed.push(path);
      }
    }
  });
  const remove = (worktree: string, force: boolean) =>
    service.removeWorktree({ containerId: "container_1", force, worktree });

  assert.deepEqual(await remove("fix-list", false), {
    error: {
      code: "WORKTREE_HAS_CHANGES",
      message: "This folder has changes that are not committed."
    }
  });
  assert.deepEqual(await remove("fix-list", true), { status: "REMOVED" });
  assert.equal("error" in (await remove("", true)), true);
  assert.deepEqual(removed, ["/workspace/.sandpilot/worktrees/fix-list"]);
});

test(
  "the worktree scripts work with Git",
  { skip: process.platform !== "linux" },
  async (t) => {
    const project = await mkdtemp(path.join(tmpdir(), "sandpilot-worktree-"));
    t.after(() => rm(project, { force: true, recursive: true }));
    const folder = path.join(project, ".sandpilot/worktrees/fix");
    const git = (args: string[], cwd = project) =>
      execFileSync("git", args, { cwd, encoding: "utf8" });
    const run = (script: string, branch: string, args: string[] = []) =>
      spawnSync("sh", ["-c", script, "sandpilot-git", ...args], {
        cwd: project,
        encoding: "utf8",
        env: { ...process.env, SANDPILOT_BRANCH: branch, SANDPILOT_WORKTREE: folder }
      });

    git(["init", "--quiet", "--initial-branch=main"]);
    git(["config", "user.name", "Ada"]);
    git(["config", "user.email", "ada@example.com"]);
    assert.match(run(addWorktreeScript, "fix").stderr, /no commit to start from/);

    await writeFile(path.join(project, ".gitignore"), ".env\nbuild\n");
    await writeFile(path.join(project, ".worktreeinclude"), ".env\nnotes.txt\n");
    git(["add", "."]);
    git(["commit", "--quiet", "--message", "Start"]);
    await writeFile(path.join(project, ".env"), "PORT=3000\n");
    await writeFile(path.join(project, "build"), "ignored, but not listed");
    await writeFile(path.join(project, "notes.txt"), "listed, but not ignored");

    assert.equal(run(addWorktreeScript, "fix").status, 0);
    assert.equal(git(["branch", "--show-current"], folder).trim(), "fix");
    assert.deepEqual(await readdir(folder), [".env", ".git", ".gitignore", ".worktreeinclude"]);
    assert.equal(git(["status", "--porcelain"]), "?? notes.txt\n");

    await writeFile(path.join(folder, "new.txt"), "not committed");
    assert.match(run(removeWorktreeScript, "fix").stderr, /contains modified or untracked files/);
    assert.equal(run(removeWorktreeScript, "fix", ["--force"]).status, 0);
    assert.equal(run(removeWorktreeScript, "fix").status, 0);
    assert.match(git(["branch", "--list", "fix"]), /fix/);

    // The branch is still there, so the folder can come back.
    assert.equal(run(addWorktreeScript, "fix").status, 0);
    assert.equal(git(["worktree", "list"]).trim().split("\n").length, 2);
    assert.equal(
      (await readFile(path.join(project, ".git/info/exclude"), "utf8")).match(/\.sandpilot/g)
        ?.length,
      1
    );
  }
);
