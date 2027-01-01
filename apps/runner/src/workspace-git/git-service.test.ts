import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWorkspaceGitService,
  parseGitStatusPorcelain,
  sanitizeGitOutput,
  type DockerWorkspaceGitClient
} from "./git-service.js";
import {
  buildGitCommitArgs,
  buildGitPushArgs,
  buildGitStageArgs,
  buildGitUnstageArgs,
  buildGitCurrentBranchArgs
} from "./docker-git-client.js";
import { githubAuthEnv } from "./github-auth-env.js";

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
