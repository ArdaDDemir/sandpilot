import { mkdir } from "node:fs/promises";
import Docker from "dockerode";
import type { DiagnosticCheck, RunnerDiagnosticsResponse } from "@sandpilot/shared";

export type DiagnosticsDockerClient = {
  ping(): Promise<unknown>;
  imageExists(imageName: string): Promise<boolean>;
};

export type RunnerDiagnosticsService = {
  getDiagnostics(): Promise<RunnerDiagnosticsResponse>;
};

type CreateRunnerDiagnosticsServiceOptions = {
  codexCliAvailable: () => Promise<boolean>;
  dockerClient?: DiagnosticsDockerClient;
  secretsRoot: string;
  workspaceImage: string;
};

const ok = (id: string, label: string, message: string): DiagnosticCheck => ({
  id,
  label,
  message,
  status: "OK"
});

const warning = (
  id: string,
  label: string,
  message: string,
  fix?: string
): DiagnosticCheck => ({
  fix,
  id,
  label,
  message,
  status: "WARNING"
});

const error = (
  id: string,
  label: string,
  message: string,
  fix?: string
): DiagnosticCheck => ({
  fix,
  id,
  label,
  message,
  status: "ERROR"
});

export const createDockerDiagnosticsClient = (
  docker = new Docker()
): DiagnosticsDockerClient => {
  return {
    async imageExists(imageName) {
      try {
        await docker.getImage(imageName).inspect();
        return true;
      } catch {
        return false;
      }
    },
    async ping() {
      await docker.ping();
    }
  };
};

export const createRunnerDiagnosticsService = ({
  codexCliAvailable,
  dockerClient = createDockerDiagnosticsClient(),
  secretsRoot,
  workspaceImage
}: CreateRunnerDiagnosticsServiceOptions): RunnerDiagnosticsService => {
  return {
    async getDiagnostics() {
      const checks: DiagnosticCheck[] = [
        ok("runner", "Runner service", "Runner RPC service is responding.")
      ];

      try {
        await dockerClient.ping();
        checks.push(ok("docker", "Docker daemon", "Docker daemon is reachable."));
      } catch (caught) {
        checks.push(
          error(
            "docker",
            "Docker daemon",
            caught instanceof Error ? caught.message : "Docker daemon is unavailable.",
            "Start Docker Desktop or the Docker daemon, then restart the runner."
          )
        );
      }

      try {
        const imageExists = await dockerClient.imageExists(workspaceImage);

        checks.push(
          imageExists
            ? ok(
                "workspace-image",
                "Workspace image",
                `Workspace image ${workspaceImage} exists.`
              )
            : warning(
                "workspace-image",
                "Workspace image",
                `Workspace image ${workspaceImage} was not found.`,
                "Run pnpm workspace:image:build."
              )
        );
      } catch (caught) {
        checks.push(
          error(
            "workspace-image",
            "Workspace image",
            caught instanceof Error
              ? caught.message
              : "Workspace image could not be inspected.",
            "Check Docker access and run pnpm workspace:image:build."
          )
        );
      }

      try {
        await mkdir(secretsRoot, { recursive: true });
        checks.push(
          ok(
            "secrets-dir",
            "Secrets directory",
            `Secrets directory is ready at ${secretsRoot}.`
          )
        );
      } catch (caught) {
        checks.push(
          error(
            "secrets-dir",
            "Secrets directory",
            caught instanceof Error
              ? caught.message
              : "Secrets directory could not be created.",
            "Set SANDPILOT_SECRETS_DIR to a writable local directory."
          )
        );
      }

      const codexAvailable = await codexCliAvailable();
      checks.push(
        codexAvailable
          ? ok("codex-cli", "Codex CLI", "Codex CLI is available on runner PATH.")
          : warning(
              "codex-cli",
              "Codex CLI",
              "Codex CLI is not installed or not available to the runner.",
              "Install Codex CLI and make sure codex --version works in the runner shell."
            )
      );

      return {
        checkedAt: new Date().toISOString(),
        checks,
        service: "runner"
      };
    }
  };
};
