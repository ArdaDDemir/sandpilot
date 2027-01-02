import type {
  AgentChatResponse,
  AgentQuestion,
  AgentSessionResponse,
  ListeningPortsResponse,
  PreviewPortResponse,
  TerminalServerMessage,
  WorkspaceCard,
  WorkspaceExecResponse,
  WorkspaceGitStatusResponse,
  WorkspaceResponse,
  WorkspaceWorktreesResponse
} from "@sandpilot/shared";
import { existsSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { pathToFileURL } from "node:url";
import WebSocket from "ws";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const apiUrl = (
  process.env.API_URL ?? `http://localhost:${process.env.API_PORT ?? 4000}`
).replace(/\/+$/, "");
const email =
  process.env.SANDPILOT_TEST_EMAIL ??
  process.env.SANDPILOT_SEED_EMAIL ??
  "admin@sandpilot.local";
const password =
  process.env.SANDPILOT_TEST_PASSWORD ??
  process.env.SANDPILOT_SEED_PASSWORD ??
  "sandpilot";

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

export const previewCookieHeader = (setCookieHeader: string) =>
  setCookieHeader
    .split(/,\s*(?=[^;,]+=)/)
    .map((item) => item.split(";")[0]?.trim())
    .filter(Boolean)
    .join("; ");

export const assertPreviewResponse = async (
  response: Response,
  expectedMarker: string
) => {
  const body = await response.text();

  if (!response.ok) {
    fail(`Preview request failed (${response.status}): ${body}`);
  }

  if (!body.includes(expectedMarker)) {
    fail(`Preview response did not include expected marker. Body:\n${body}`);
  }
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

const terminalUrlFor = (workspaceId: string) => {
  const baseUrl = apiUrl
    .replace(/^http:/, "ws:")
    .replace(/^https:/, "wss:")
    .replace(/\/+$/, "");

  return `${baseUrl}/workspaces/${encodeURIComponent(workspaceId)}/terminal`;
};

const startPreviewServer = async (workspaceId: string) => {
  log("Starting preview smoke HTTP server on port 3000");
  const command = [
    "printf 'sandpilot preview smoke\\n' > index.html",
    "nohup python3 -m http.server 3000 --bind 0.0.0.0 >/tmp/sandpilot-preview-smoke.log 2>&1 &"
  ].join(" && ");

  await new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(terminalUrlFor(workspaceId), {
      headers: {
        Cookie: cookieHeader
      }
    });
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error("Timed out while starting preview smoke server"));
    }, 5000);

    socket.on("message", (message) => {
      const parsed = JSON.parse(message.toString()) as TerminalServerMessage;

      if (parsed.type === "connected") {
        socket.send(
          JSON.stringify({
            type: "input",
            data: `${command}\r`
          })
        );
        setTimeout(() => {
          clearTimeout(timeout);
          socket.close();
          resolve();
        }, 1500);
      }

      if (parsed.type === "error") {
        clearTimeout(timeout);
        socket.close();
        reject(new Error(parsed.message));
      }
    });

    socket.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
};

/** Not every system resolves names under localhost, as browsers do. */
const fetchPreviewHost = (url: URL, cookie = "") =>
  new Promise<Response>((resolve, reject) => {
    const request = url.protocol === "https:" ? httpsRequest : httpRequest;

    request(
      url,
      {
        headers: { cookie, host: url.host },
        hostname: url.hostname.endsWith(".localhost") ? "localhost" : url.hostname
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () =>
          resolve(
            new Response(Buffer.concat(chunks), {
              headers: Object.entries(response.headersDistinct).flatMap(
                ([name, values]) =>
                  (values ?? []).map((value): [string, string] => [name, value])
              ),
              status: response.statusCode
            })
          )
        );
      }
    )
      .on("error", reject)
      .end();
  });

/** Opens a preview as the dashboard does, including the sign-in to its hostname. */
const openPreview = async (openUrl: string) => {
  const opened = await fetch(openUrl, {
    headers: {
      Cookie: cookieHeader
    },
    redirect: "manual"
  });
  const location = opened.headers.get("location");

  if (!location) {
    return opened;
  }

  const sessionUrl = new URL(location);
  const session = await fetchPreviewHost(sessionUrl);

  return fetchPreviewHost(
    new URL(session.headers.get("location") ?? "/", sessionUrl),
    getSetCookie(session.headers)
  );
};

const verifyPreview = async (workspaceId: string) => {
  await startPreviewServer(workspaceId);

  const { ports } = await requestJson<ListeningPortsResponse>(
    `/workspaces/${encodeURIComponent(workspaceId)}/listening-ports`
  );

  if (!ports?.some(({ port }) => port === 3000)) {
    fail(`The server on port 3000 was not found: ${JSON.stringify(ports)}`);
  }

  log("Exposing preview port 3000");
  const preview = await requestJson<PreviewPortResponse>(
    `/workspaces/${encodeURIComponent(workspaceId)}/preview-ports`,
    {
      body: JSON.stringify({
        internalPort: 3000
      }),
      method: "POST"
    }
  );

  if (preview.previewPort.status !== "RUNNING") {
    fail(
      `Preview port 3000 was not reachable: ${JSON.stringify(preview.previewPort)}`
    );
  }

  log(`Fetching preview URL ${preview.previewPort.previewUrl}`);
  await assertPreviewResponse(
    await openPreview(preview.previewPort.openUrl),
    "sandpilot preview smoke"
  );
  log("Preview smoke OK");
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

/** Starts Claude Code on a branch of its own. Without an account it asks for a theme first. */
const verifyAgentSession = async (workspaceId: string) => {
  const branch = "smoke/agent";
  const path = `/workspaces/${encodeURIComponent(workspaceId)}`;
  log(`Starting Claude Code on ${branch}`);
  const started = await requestJson<AgentSessionResponse>(`${path}/agent-sessions`, {
    body: JSON.stringify({ accountId: null, branch, provider: "CLAUDE" }),
    method: "POST"
  }).catch((error: Error) => {
    if (error.message.includes("AGENT_CLI_NOT_FOUND")) {
      return null;
    }

    throw error;
  });

  if (!started) {
    log("Skipped, because Claude Code is not in the workspace image");
    return;
  }

  const { agentSession } = started;
  const sessionPath = `${path}/agent-sessions/${encodeURIComponent(agentSession.id)}`;
  const folder = agentSession.worktreePath?.split("/").at(-1);

  const waitForQuestion = async (previousId?: string): Promise<AgentQuestion> => {
    for (let attempt = 1; attempt <= 60; attempt += 1) {
      const { question } = await requestJson<AgentChatResponse>(`${sessionPath}/messages`);

      if (question && question.id !== previousId) {
        log(`The agent asks: ${question.details.split("\n")[0]}`);
        return question;
      }

      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });
    }

    return fail("The agent did not ask anything within 30 seconds.");
  };

  const question = await waitForQuestion();

  if (question.options.length === 0) {
    fail(`The first question has no answers: ${JSON.stringify(question)}`);
  }

  await requestJson(`${sessionPath}/answer`, {
    body: JSON.stringify({ option: 0, questionId: question.id }),
    method: "POST"
  });
  await waitForQuestion(question.id);

  const { worktrees } = await requestJson<WorkspaceWorktreesResponse>(`${path}/git/worktrees`);
  const { files } = await requestJson<WorkspaceGitStatusResponse>(
    `${path}/git/status?worktree=${folder}`
  );

  if (!worktrees.some((item) => item.name === folder && item.branch === branch) || files.length) {
    fail(
      `Expected an unchanged folder on ${branch}. Got: ${JSON.stringify({ files, folder, worktrees })}`
    );
  }

  await requestJson(`${sessionPath}/stop`, { method: "POST" });
  await requestJson(`${path}/git/worktrees/${folder}`, { method: "DELETE" });
  log("Agent session smoke OK");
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
  await verifyPreview(workspace.id);
  await verifyAgentSession(workspace.id);

  await stopWorkspace(workspace);
  smokeWorkspaceId = null;
  log("PASS");
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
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
}
