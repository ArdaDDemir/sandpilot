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
  userId: string;
};

type CodexAuthManagerOptions = {
  codexCliAvailable?: () => Promise<boolean>;
  localCodexHome?: string;
  resolveCodexCommand?: () => Promise<ResolvedCodexCommand>;
  secretsRoot: string;
  spawnProcess?: SpawnProcess;
  timeoutMs?: number;
};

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
    const existingJob = this.jobs.get(request.userId);

    if (existingJob && existingJob.status === "PENDING") {
      return {
        status: "PENDING",
        message: "Codex auth is already running"
      };
    }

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

    const codexHome = this.codexHomeForUser(request.userId);
    await mkdir(codexHome, { recursive: true });

    if (await this.importExistingLocalAuth(codexHome)) {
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
        this.finish(request.userId, "TIMEOUT", "Codex auth timed out");
        child.kill();
      }, this.timeoutMs),
      userId: request.userId
    };

    this.jobs.set(request.userId, job);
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
      this.finish(request.userId, "ERROR", error.message);
    });
    child.on("exit", async (code, signal) => {
      if (job.status !== "PENDING") {
        return;
      }

      if (code === 0 && (await this.authFileExists(request.userId))) {
        this.finish(request.userId, "CONNECTED", "Codex auth completed");
        return;
      }

      this.finish(
        request.userId,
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

  async status(userId: string): Promise<CodexAuthStatusResponse> {
    const job = this.jobs.get(userId);

    if (job) {
      return {
        status: job.status,
        message: job.status === "PENDING" ? "Codex auth is running" : "Codex auth finished"
      };
    }

    if (await this.authFileExists(userId)) {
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

  async disconnect(userId: string): Promise<CodexAuthDisconnectResponse> {
    const job = this.jobs.get(userId);

    if (job && job.status === "PENDING") {
      this.finish(userId, "CANCELLED", "Codex auth was cancelled");
      job.child.kill();
    }

    await rm(this.codexHomeForUser(userId), {
      force: true,
      recursive: true
    });

    return {
      status: "DISCONNECTED",
      message: "Codex auth files removed"
    };
  }

  subscribe(
    userId: string,
    subscriber: (event: CodexAuthEvent) => void
  ): () => void {
    const job = this.jobs.get(userId);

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
    userId: string,
    status: "CONNECTED" | "ERROR" | "TIMEOUT" | "CANCELLED",
    message: string
  ) {
    const job = this.jobs.get(userId);

    if (!job) {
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

  private codexHomeForUser(userId: string) {
    return this.pathResolver.providerDir(userId, "codex");
  }

  private async authFileExists(userId: string) {
    try {
      await access(path.join(this.codexHomeForUser(userId), "auth.json"));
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
