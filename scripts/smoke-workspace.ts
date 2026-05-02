import type {
  WorkspaceCard,
  WorkspaceExecResponse,
  WorkspaceGitStatusResponse,
  WorkspaceResponse
} from "@sandpilot/shared";

const apiUrl = (process.env.API_URL ?? "http://localhost:4000").replace(/\/+$/, "");
const email = process.env.SANDPILOT_TEST_EMAIL ?? "admin@sandpilot.local";
const password = process.env.SANDPILOT_TEST_PASSWORD ?? "sandpilot";

let cookieHeader = "";
let smokeWorkspaceId: string | null = null;

const log = (message: string) => {
  console.log(`[smoke:workspace] ${message}`);
};

const fail = (message: string): never => {
  throw new Error(message);
};

const getSetCookie = (headers: Headers) => {
  const withGetSetCookie = headers as Headers & {
    getSetCookie?: () => string[];
  };
  const cookies = withGetSetCookie.getSetCookie?.();

  if (cookies && cookies.length > 0) {
    return cookies.map((item) => item.split(";")[0]).join("; ");
  }

  return headers.get("set-cookie")?.split(";")[0] ?? "";
};

const requestJson = async <T>(
  path: string,
  options: RequestInit = {}
): Promise<T> => {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");

  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (cookieHeader) {
    headers.set("Cookie", cookieHeader);
  }

  const response = await fetch(`${apiUrl}${path}`, {
    ...options,
    headers
  });
  const bodyText = await response.text();
  const body = bodyText ? JSON.parse(bodyText) : null;

  if (!response.ok) {
    fail(`${options.method ?? "GET"} ${path} failed (${response.status}): ${bodyText}`);
  }

  return body as T;
};

const login = async () => {
  log(`Logging in as ${email}`);
  const response = await fetch(`${apiUrl}/auth/login`, {
    body: JSON.stringify({
      email,
      password
    }),
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json"
    },
    method: "POST"
  });

  if (!response.ok) {
    fail(`Login failed (${response.status}): ${await response.text()}`);
  }

  cookieHeader = getSetCookie(response.headers);

  if (!cookieHeader) {
    fail("Login did not return a session cookie.");
  }

  log("Login OK");
};

const createWorkspace = async () => {
  const name = `smoke-test-${Date.now()}`;
  log(`Creating workspace ${name}`);
  const response = await requestJson<WorkspaceResponse>("/workspaces", {
    body: JSON.stringify({
      name,
      repoUrl: ""
    }),
    method: "POST"
  });

  smokeWorkspaceId = response.workspace.id;
  log(`Workspace created: ${response.workspace.id}`);
  return response.workspace;
};

const waitForRunning = async (workspaceId: string) => {
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    const response = await requestJson<WorkspaceResponse>(
      `/workspaces/${encodeURIComponent(workspaceId)}`
    );

    if (response.workspace.status === "RUNNING") {
      log("Workspace is RUNNING");
      return response.workspace;
    }

    if (response.workspace.status === "ERROR") {
      fail("Workspace entered ERROR state.");
    }

    await new Promise((resolve) => {
      setTimeout(resolve, 1000);
    });
  }

  fail("Workspace did not become RUNNING within 30 seconds.");
};

const execWorkspace = async (workspaceId: string, argv: string[]) => {
  const result = await requestJson<WorkspaceExecResponse>(
    `/workspaces/${encodeURIComponent(workspaceId)}/exec`,
    {
      body: JSON.stringify({ argv }),
      method: "POST"
    }
  );

  if (result.exitCode !== 0) {
    fail(
      `Command failed: ${argv.join(" ")}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`
    );
  }

  log(`OK: ${argv.join(" ")} -> ${result.stdout.trim() || result.stderr.trim()}`);
  return result;
};

const writeFile = async (workspaceId: string, path: string, content: string) => {
  await requestJson(`/workspaces/${encodeURIComponent(workspaceId)}/files/write`, {
    body: JSON.stringify({
      content,
      path
    }),
    method: "PUT"
  });
  log(`Wrote ${path}`);
};

const verifyGitStatus = async (workspaceId: string) => {
  const status = await requestJson<WorkspaceGitStatusResponse>(
    `/workspaces/${encodeURIComponent(workspaceId)}/git/status`
  );
  const readme = status.files.find((file) => file.path === "README.md");

  if (!readme?.unstaged) {
    fail(`Expected README.md to be unstaged/modified. Got: ${JSON.stringify(status)}`);
  }

  log("Git status shows README.md modified");
};

const stopWorkspace = async (workspace: WorkspaceCard) => {
  log("Stopping smoke workspace");
  await requestJson<WorkspaceResponse>(
    `/workspaces/${encodeURIComponent(workspace.id)}/stop`,
    {
      method: "POST"
    }
  );
  log("Workspace stopped");
};

const main = async () => {
  log(`Using API ${apiUrl}`);
  await login();
  const workspace = await createWorkspace();
  await waitForRunning(workspace.id);

  await execWorkspace(workspace.id, ["whoami"]);
  await execWorkspace(workspace.id, ["pwd"]);
  await execWorkspace(workspace.id, ["python3", "--version"]);
  await execWorkspace(workspace.id, ["node", "--version"]);
  await execWorkspace(workspace.id, ["git", "--version"]);

  await execWorkspace(workspace.id, ["git", "init"]);
  await execWorkspace(workspace.id, [
    "git",
    "config",
    "user.email",
    "agent@sandpilot.local"
  ]);
  await execWorkspace(workspace.id, ["git", "config", "user.name", "Agent"]);
  await writeFile(workspace.id, "README.md", "hello\n");
  await execWorkspace(workspace.id, ["git", "add", "README.md"]);
  await execWorkspace(workspace.id, ["git", "commit", "-m", "initial"]);
  await writeFile(workspace.id, "README.md", "hello\nchanged\n");
  await verifyGitStatus(workspace.id);

  log("Preview process smoke is manual for now: run python3 -m http.server 3000 --bind 0.0.0.0 in the Terminal tab, then expose port 3000.");

  await stopWorkspace(workspace);
  smokeWorkspaceId = null;
  log("PASS");
};

main().catch((error: unknown) => {
  console.error(
    `[smoke:workspace] FAIL: ${
      error instanceof Error ? error.message : "Unknown error"
    }`
  );

  if (smokeWorkspaceId) {
    console.error(
      `[smoke:workspace] Workspace left for inspection: ${smokeWorkspaceId}`
    );
  }

  process.exit(1);
});
