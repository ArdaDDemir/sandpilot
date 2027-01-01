import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWorkspaceGitService,
  parseGitBranchRefs,
  parseGitStatusPorcelain,
  sanitizeGitOutput,
  type DockerWorkspaceGitClient
} from "./git-service.js";
import {
  buildGitCommitArgs,
  buildGitPushArgs,
  buildGitStageArgs,
  buildGitSwitchArgs,
  buildGitUnstageArgs,
  buildGitCurrentBranchArgs
} from "./docker-git-client.js";
import { parseGitHubRemote, validateGitBranchName } from "@sandpilot/shared";
import { githubAuthEnv } from "./github-auth-env.js";

const unusedBranchMethods = {
  async branches(): Promise<never> {
    throw new Error("not used");
  },
  async remoteUrl(): Promise<never> {
    throw new Error("not used");
  },
  async switchBranch(): Promise<never> {
    throw new Error("not used");
  }
};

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

test("git credentials are scoped to github.com and omitted when absent", () => {
  assert.deepEqual(githubAuthEnv(null), []);
  assert.deepEqual(githubAuthEnv("Authorization: Basic abc"), [
    "GIT_CONFIG_COUNT=1",
    "GIT_CONFIG_KEY_0=http.https://github.com/.extraheader",
    "GIT_CONFIG_VALUE_0=Authorization: Basic abc"
  ]);
});

test("workspace git service reads status and diff through docker client", async () => {
  const calls: unknown[] = [];
  const client: DockerWorkspaceGitClient = {
    ...unusedBranchMethods,
    async commit() {
      throw new Error("not used");
    },
    async currentBranch() {
      throw new Error("not used");
    },
    async diff(input) {
      calls.push(input);
      return "diff --git a/README.md b/README.md\n";
    },
    async push() {
      throw new Error("not used");
    },
    async stage() {
      throw new Error("not used");
    },
    async status() {
      return " M README.md\0";
    },
    async unstage() {
      throw new Error("not used");
    }
  };
  const service = createWorkspaceGitService({ dockerClient: client });

  assert.deepEqual(await service.status("container_1"), {
    files: [
      {
        path: "README.md",
        status: "modified",
        staged: false,
        unstaged: true
      }
    ]
  });
  assert.deepEqual(await service.diff("container_1", "README.md"), {
    diff: "diff --git a/README.md b/README.md\n",
    path: "README.md"
  });
  assert.deepEqual(calls, [
    {
      containerId: "container_1",
      path: "README.md"
    }
  ]);
});

test("workspace git service rejects dangerous diff paths before docker calls", async () => {
  let called = false;
  const client: DockerWorkspaceGitClient = {
    ...unusedBranchMethods,
    async commit() {
      throw new Error("not used");
    },
    async currentBranch() {
      throw new Error("not used");
    },
    async diff() {
      called = true;
      return "";
    },
    async push() {
      throw new Error("not used");
    },
    async stage() {
      throw new Error("not used");
    },
    async status() {
      return "";
    },
    async unstage() {
      throw new Error("not used");
    }
  };
  const service = createWorkspaceGitService({ dockerClient: client });

  assert.deepEqual(await service.diff("container_1", "../secret"), {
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
    ...unusedBranchMethods,
    async commit() {
      throw new Error("not used");
    },
    async currentBranch() {
      throw new Error("not used");
    },
    async diff() {
      throw new Error("not used");
    },
    async push() {
      throw new Error("not used");
    },
    async stage(input) {
      calls.push(["stage", input]);
      return result;
    },
    async status() {
      throw new Error("not used");
    },
    async unstage(input) {
      calls.push(["unstage", input]);
      return result;
    }
  };
  const service = createWorkspaceGitService({ dockerClient: client });

  assert.deepEqual(await service.stage("container_1", ["./README.md"]), result);
  assert.deepEqual(await service.unstage("container_1", ["/workspace/src/app.ts"]), result);
  assert.deepEqual(calls, [
    [
      "stage",
      {
        containerId: "container_1",
        paths: ["README.md"]
      }
    ],
    [
      "unstage",
      {
        containerId: "container_1",
        paths: ["src/app.ts"]
      }
    ]
  ]);
});

test("workspace git service rejects dangerous stage paths before docker calls", async () => {
  let called = false;
  const client: DockerWorkspaceGitClient = {
    ...unusedBranchMethods,
    async commit() {
      throw new Error("not used");
    },
    async currentBranch() {
      throw new Error("not used");
    },
    async diff() {
      throw new Error("not used");
    },
    async push() {
      throw new Error("not used");
    },
    async stage() {
      called = true;
      return {
        exitCode: 0,
        stdout: "",
        stderr: ""
      };
    },
    async status() {
      throw new Error("not used");
    },
    async unstage() {
      throw new Error("not used");
    }
  };
  const service = createWorkspaceGitService({ dockerClient: client });

  assert.deepEqual(await service.stage("container_1", ["../secret"]), {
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
      ...unusedBranchMethods,
      async commit() {
        throw new Error("not used");
      },
      async currentBranch() {
        throw new Error("not used");
      },
      async diff() {
        throw new Error("not used");
      },
      async push() {
        throw new Error("not used");
      },
      async stage() {
        throw new Error("not used");
      },
      async status() {
        throw new Error("not used");
      },
      async unstage() {
        throw new Error("not used");
      }
    }
  });

  assert.deepEqual(await service.commit("container_1", "  "), {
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
      ...unusedBranchMethods,
      async commit() {
        throw new Error("not used");
      },
      async currentBranch(input) {
        calls.push(["currentBranch", input]);
        return "main\n";
      },
      async diff() {
        throw new Error("not used");
      },
      async push(input) {
        calls.push(["push", input]);
        return result;
      },
      async stage() {
        throw new Error("not used");
      },
      async status() {
        throw new Error("not used");
      },
      async unstage() {
        throw new Error("not used");
      }
    }
  });

  assert.deepEqual(await service.push("container_1"), {
    ...result,
    remote: "origin",
    branch: "main"
  });
  assert.deepEqual(calls, [
    [
      "currentBranch",
      {
        containerId: "container_1"
      }
    ],
    [
      "push",
      {
        containerId: "container_1",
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
      ...unusedBranchMethods,
      async commit() {
        throw new Error("Author identity unknown\nunable to auto-detect email address");
      },
      async currentBranch() {
        throw new Error("not used");
      },
      async diff() {
        throw new Error("not used");
      },
      async push() {
        throw new Error("not used");
      },
      async stage() {
        throw new Error("not used");
      },
      async status() {
        throw new Error("not used");
      },
      async unstage() {
        throw new Error("not used");
      }
    }
  });

  assert.deepEqual(await service.commit("container_1", "initial"), {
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
  const unused = async (): Promise<never> => {
    throw new Error("not used");
  };
  const service = createWorkspaceGitService({
    dockerClient: {
      async branches() {
        return "refs/heads/main\n";
      },
      commit: unused,
      async currentBranch() {
        return "main\n";
      },
      diff: unused,
      push: unused,
      async remoteUrl({ remote }) {
        assert.equal(remote, "origin");
        return "https://user:password@github.com/example/repo.git";
      },
      stage: unused,
      status: unused,
      async switchBranch(input) {
        switched.push(input);
        return { exitCode: 0, stderr: "Switched to a new branch", stdout: "" };
      },
      unstage: unused
    }
  });

  assert.deepEqual(await service.branches("container_1"), {
    branches: ["main"],
    current: "main",
    github: { name: "repo", owner: "example" }
  });
  assert.equal("error" in (await service.switchBranch("container_1", "--detach", false)), true);
  assert.deepEqual(switched, []);
  assert.deepEqual(await service.switchBranch("container_1", " feat/a ", true), {
    branch: "feat/a",
    exitCode: 0,
    stderr: "Switched to a new branch",
    stdout: ""
  });
  assert.deepEqual(switched, [
    { branch: "feat/a", containerId: "container_1", create: true }
  ]);
  assert.deepEqual(buildGitSwitchArgs("feat/a", true), ["switch", "--create", "feat/a"]);
  assert.deepEqual(buildGitSwitchArgs("main", false), ["switch", "main"]);
});
