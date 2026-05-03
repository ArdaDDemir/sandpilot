import { spawn } from "node:child_process";

export type ResolvedCodexCommand = {
  argsPrefix: string[];
  command: string;
  shell?: boolean;
};

type ProbeCommand = (command: string, args: string[]) => Promise<boolean>;

type ResolveCodexCommandOptions = {
  platform?: NodeJS.Platform | string;
  probe?: ProbeCommand;
};

export class CodexCommandNotFoundError extends Error {
  constructor() {
    super("Codex CLI is not installed or not available to the runner.");
    this.name = "CodexCommandNotFoundError";
  }
}

const codexCandidatesForPlatform = (platform: NodeJS.Platform | string) =>
  platform === "win32" ? ["codex.cmd", "codex.exe", "codex"] : ["codex"];

const defaultProbeForPlatform =
  (platform: NodeJS.Platform | string): ProbeCommand =>
  async (command, args) => {
  return new Promise<boolean>((resolve) => {
    let child;

    try {
      child = spawn(command, args, {
        shell: platform === "win32",
        windowsHide: true
      });
    } catch {
      resolve(false);
      return;
    }

    child.once("error", () => resolve(false));
    child.once("exit", (code) => resolve(code === 0));
  });
};

export const resolveCodexCommand = async ({
  platform = process.platform,
  probe = defaultProbeForPlatform(platform)
}: ResolveCodexCommandOptions = {}): Promise<ResolvedCodexCommand> => {
  for (const command of codexCandidatesForPlatform(platform)) {
    if (await probe(command, ["--version"])) {
      return {
        argsPrefix: [],
        command,
        shell: platform === "win32"
      };
    }
  }

  throw new CodexCommandNotFoundError();
};
