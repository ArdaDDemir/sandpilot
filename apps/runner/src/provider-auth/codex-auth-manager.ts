import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import { access, copyFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type {
  CodexAuthDisconnectResponse,
  CodexAuthEvent,
  CodexAuthStartRequest,
  CodexAuthStartResponse,
  CodexAuthStatusResponse,
  CodexLogin,
  RpcResult
} from "@sandpilot/shared";
import { createSecretPathResolver } from "../secrets/secret-paths.js";
import {
  CodexCommandNotFoundError,
  resolveCodexCommand,
  type ResolvedCodexCommand
} from "./codex-command.js";

type MinimalChildProcess = EventEmitter & {
  stdout?: EventEmitter;
  stderr?: EventEmitter;
  kill(signal?: NodeJS.Signals | number): boolean;
};

type SpawnProcess = (
  command: string,
  args: string[],
  options: {
    env: NodeJS.ProcessEnv;
    shell?: boolean;
    windowsHide: boolean;
  }
) => MinimalChildProcess;

type CodexAuthJob = {
  child: MinimalChildProcess;
  events: CodexAuthEvent[];
  lastOutputLine?: string;
  status: CodexAuthStatusResponse["status"];
  subscribers: Set<(event: CodexAuthEvent) => void>;
  timeout: NodeJS.Timeout;
};

type CodexAuthManagerOptions = {
  codexCliAvailable?: () => Promise<boolean>;
  localCodexHome?: string;
  resolveCodexCommand?: () => Promise<ResolvedCodexCommand>;
  secretsRoot: string;
  spawnProcess?: SpawnProcess;
  timeoutMs?: number;
};

const jobKeyFor = ({ accountId, userId }: CodexLogin) => JSON.stringify([userId, accountId]);

const codexNotFoundError = {
  code: "CODEX_CLI_NOT_FOUND" as const,
  message: "Codex CLI is not installed or not available to the runner."
};

const sensitivePatterns = [
  /auth\.json/i,
  /access[_-]?token/i,
  /refresh[_-]?token/i,
  /id[_-]?token/i,
  /api[_-]?key/i,
  /bearer\s+[a-z0-9._-]+/i,
  /"token"\s*:/i,
  /secret/i
];

const escapeCharacter = String.fromCharCode(27);
const bellCharacter = String.fromCharCode(7);

const stripAnsiCodes = (value: string) => {
  let output = "";

  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === escapeCharacter && value[index + 1] === "[") {
      index += 2;

      while (index < value.length && !/[A-Za-z]/.test(value[index] ?? "")) {
        index += 1;
      }

      continue;
    }

    if (value[index] === escapeCharacter && value[index + 1] === "]") {
      index += 2;

      while (index < value.length) {
        if (value[index] === bellCharacter) {
          break;
        }

        if (value[index] === escapeCharacter && value[index + 1] === "\\") {
          index += 1;
          break;
        }

        index += 1;
      }

      continue;
    }

    output += value[index];
  }

  return output;
};

export const sanitizeCodexAuthLine = (line: string) => {
  const normalized = stripAnsiCodes(line).trim();

  if (!normalized) {
    return "";
  }

  if (sensitivePatterns.some((pattern) => pattern.test(normalized))) {
    return "[redacted sensitive auth output]";
  }

  return normalized;
};

const defaultSpawnProcess: SpawnProcess = (command, args, options) => {
  return spawn(command, args, {
    env: options.env,
    shell: options.shell,
    windowsHide: options.windowsHide
  });
};

export const checkCodexCliAvailable = async () => {
  try {
    await resolveCodexCommand();
    return true;
  } catch {
    return false;
  }
};

export class CodexAuthManager {
  private readonly codexCliAvailable: () => Promise<boolean>;
  private readonly localCodexHome: string;
  private readonly jobs = new Map<string, CodexAuthJob>();
  // Starting takes a while, and two sign-ins must not write to one directory.
  private readonly starting = new Map<string, { cancelled: boolean }>();
  private readonly pathResolver: ReturnType<typeof createSecretPathResolver>;
  private readonly resolveCodexCommand: () => Promise<ResolvedCodexCommand>;
  private readonly spawnProcess: SpawnProcess;
  private readonly timeoutMs: number;

  constructor(options: CodexAuthManagerOptions) {
    this.codexCliAvailable = options.codexCliAvailable ?? checkCodexCliAvailable;
    this.localCodexHome = path.resolve(
      options.localCodexHome ??
        path.join(process.env.USERPROFILE ?? process.env.HOME ?? "", ".codex")
    );
    this.pathResolver = createSecretPathResolver({
      secretsRoot: options.secretsRoot
    });
    this.resolveCodexCommand =
      options.resolveCodexCommand ??
      (options.codexCliAvailable
        ? async () => ({
            argsPrefix: [],
            command: "codex"
          })
        : resolveCodexCommand);
    this.spawnProcess = options.spawnProcess ?? defaultSpawnProcess;
    this.timeoutMs = options.timeoutMs ?? 10 * 60 * 1000;
  }

  get secretsRoot() {
    return this.pathResolver.root;
  }

  async isCodexCliAvailable() {
    try {
      return await this.codexCliAvailable();
    } catch {
      return false;
    }
  }

  async start(
    request: CodexAuthStartRequest
  ): Promise<RpcResult<CodexAuthStartResponse>> {
    const jobKey = jobKeyFor(request);

    if (this.starting.has(jobKey) || this.jobs.get(jobKey)?.status === "PENDING") {
      return {
        status: "PENDING",
        message: "Codex auth is already running"
      };
    }

    const attempt = { cancelled: false };
    this.starting.set(jobKey, attempt);

    try {
      return await this.startJob(request, jobKey, attempt);
    } finally {
      if (this.starting.get(jobKey) === attempt) {
        this.starting.delete(jobKey);
      }
    }
  }

  private async startJob(
    request: CodexAuthStartRequest,
    jobKey: string,
    attempt: { cancelled: boolean }
  ): Promise<RpcResult<CodexAuthStartResponse>> {
    let codexCommand: ResolvedCodexCommand;

    try {
      codexCommand = await this.resolveCodexCommand();
    } catch (error) {
      if (error instanceof CodexCommandNotFoundError) {
        return {
          error: codexNotFoundError
        };
      }

      return {
        error: codexNotFoundError
      };
    }

    if (!(await this.codexCliAvailable())) {
      return {
        error: codexNotFoundError
      };
    }

    const codexHome = this.codexHomeFor(request);
    await mkdir(codexHome, { recursive: true });
    const imported =
      request.importLocal && (await this.importExistingLocalAuth(codexHome));

    if (attempt.cancelled) {
      await rm(codexHome, { force: true, recursive: true });
      return {
        error: {
          code: "CODEX_CREDENTIALS_NOT_FOUND",
          message: "The account was removed while the sign-in started."
        }
      };
    }

    if (imported) {
      return {
        status: "CONNECTED",
        message: "Imported existing local Codex login"
      };
    }

    const child = this.spawnProcess(
      codexCommand.command,
      [...codexCommand.argsPrefix, "login", "--device-auth"],
      {
        env: {
          ...process.env,
          CODEX_HOME: codexHome
        },
        shell: codexCommand.shell,
        windowsHide: true
      }
    );

    const job: CodexAuthJob = {
      child,
      events: [],
      status: "PENDING",
      subscribers: new Set(),
      timeout: setTimeout(() => {
        this.finish(job, "TIMEOUT", "Codex auth timed out");
        child.kill();
      }, this.timeoutMs)
    };

    this.jobs.set(jobKey, job);
    this.emit(job, {
      type: "status",
      status: "CONNECTING",
      message: "Codex device auth started",
      createdAt: new Date().toISOString()
    });

    child.stdout?.on("data", (data) => {
      this.handleOutput(job, "stdout", data);
    });
    child.stderr?.on("data", (data) => {
      this.handleOutput(job, "stderr", data);
    });
    child.on("error", (error) => {
      this.finish(job, "ERROR", error.message);
    });
    child.on("exit", async (code, signal) => {
      if (job.status !== "PENDING") {
        return;
      }

      if (code === 0 && (await this.authFileExists(request))) {
        this.finish(job, "CONNECTED", "Codex auth completed");
        return;
      }

      this.finish(
        job,
        "ERROR",
        job.lastOutputLine ??
          (signal
            ? `Codex auth exited with signal ${signal}`
            : `Codex auth exited with code ${code ?? "unknown"}`)
      );
    });

    return {
      status: "PENDING",
      message: "Codex auth started"
    };
  }

  async status(login: CodexLogin): Promise<CodexAuthStatusResponse> {
    const job = this.jobs.get(jobKeyFor(login));

    if (job) {
      return {
        status: job.status,
        message: job.status === "PENDING" ? "Codex auth is running" : "Codex auth finished"
      };
    }

    if (await this.authFileExists(login)) {
      return {
        status: "CONNECTED",
        message: "Codex auth file exists"
      };
    }

    return {
      status: "NOT_STARTED",
      message: "Codex auth has not started"
    };
  }

  async disconnect(login: CodexLogin): Promise<CodexAuthDisconnectResponse> {
    const job = this.jobs.get(jobKeyFor(login));
    const attempt = this.starting.get(jobKeyFor(login));

    if (attempt) {
      attempt.cancelled = true;
    }

    if (job && job.status === "PENDING") {
      this.finish(job, "CANCELLED", "Codex auth was cancelled");
      job.child.kill();
    }

    this.jobs.delete(jobKeyFor(login));
    await rm(this.codexHomeFor(login), {
      force: true,
      recursive: true
    });

    return {
      status: "DISCONNECTED",
      message: "Codex auth files removed"
    };
  }

  subscribe(
    login: CodexLogin,
    subscriber: (event: CodexAuthEvent) => void
  ): () => void {
    const job = this.jobs.get(jobKeyFor(login));

    if (!job) {
      subscriber({
        type: "status",
        status: "ERROR",
        message: "No Codex auth job is running",
        createdAt: new Date().toISOString()
      });
      return () => {};
    }

    for (const event of job.events) {
      subscriber(event);
    }

    job.subscribers.add(subscriber);

    return () => {
      job.subscribers.delete(subscriber);
    };
  }

  private handleOutput(
    job: CodexAuthJob,
    stream: "stdout" | "stderr",
    data: unknown
  ) {
    const lines = String(data)
      .split(/\r?\n/)
      .map(sanitizeCodexAuthLine)
      .filter(Boolean);

    for (const line of lines) {
      job.lastOutputLine = line;
      this.emit(job, {
        type: "output",
        stream,
        line,
        createdAt: new Date().toISOString()
      });
    }
  }

  private finish(
    job: CodexAuthJob,
    status: "CONNECTED" | "ERROR" | "TIMEOUT" | "CANCELLED",
    message: string
  ) {
    // A process that was stopped still reports its exit.
    if (job.status !== "PENDING") {
      return;
    }

    job.status = status;
    clearTimeout(job.timeout);
    this.emit(job, {
      type: "status",
      status,
      message,
      createdAt: new Date().toISOString()
    });
  }

  private emit(job: CodexAuthJob, event: CodexAuthEvent) {
    job.events.push(event);

    for (const subscriber of job.subscribers) {
      subscriber(event);
    }
  }

  private codexHomeFor({ accountId, userId }: CodexLogin) {
    return this.pathResolver.codexDir(userId, accountId);
  }

  private async authFileExists(login: CodexLogin) {
    try {
      await access(path.join(this.codexHomeFor(login), "auth.json"));
      return true;
    } catch {
      return false;
    }
  }

  private async importExistingLocalAuth(targetCodexHome: string) {
    const sourceAuthFile = path.join(this.localCodexHome, "auth.json");
    const targetAuthFile = path.join(targetCodexHome, "auth.json");

    if (path.resolve(sourceAuthFile) === path.resolve(targetAuthFile)) {
      return false;
    }

    try {
      await access(sourceAuthFile);
      await copyFile(sourceAuthFile, targetAuthFile);
      return true;
    } catch {
      return false;
    }
  }
}
