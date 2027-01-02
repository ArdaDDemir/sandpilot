import { mkdir } from "node:fs/promises";
import Docker from "dockerode";
import type { DiagnosticCheck, RunnerDiagnosticsResponse } from "@sandpilot/shared";
import type { WorkspaceNetworkStatus } from "../workspace-network/workspace-network.js";

export type DiagnosticsDockerClient = {
  getSystemUsage?(): Promise<{
    imagesBytes: number;
    volumesBytes: number;
  }>;
  getWorkspaceResourceCounts?(): Promise<{
    containers: number;
    volumes: number;
  }>;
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
  workspaceNetworkStatus?: () => WorkspaceNetworkStatus;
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

const gib = 1024 * 1024 * 1024;
const dockerUsageWarningBytes = 50 * gib;
const workspaceContainerWarningCount = 10;
const workspaceVolumeWarningCount = 20;

const networkCheck = ({ allowedHosts, blockedHosts }: WorkspaceNetworkStatus) => {
  if (allowedHosts === null) {
    return ok(
      "workspace-network",
      "Workspace network",
      "New workspaces can reach every address, unless you choose their hosts when you create them. Set SANDPILOT_WORKSPACE_ALLOWED_HOSTS to limit all of them."
    );
  }

  const blocked =
    blockedHosts.length > 0
      ? ` Blocked since the runner started: ${blockedHosts.join(", ")}.`
      : "";

  return ok(
    "workspace-network",
    "Workspace network",
    `New workspaces can reach ${allowedHosts} allowed host names.${blocked}`
  );
};

const formatBytes = (value: number) => `${(value / gib).toFixed(1)} GB`;

export const createDockerDiagnosticsClient = (
  docker = new Docker()
): DiagnosticsDockerClient => {
  return {
    async getSystemUsage() {
      const usage = await docker.df();
      const imageBytes =
        usage.Images?.reduce(
          (total: number, image: { Size?: number }) => total + (image.Size ?? 0),
          0
        ) ?? 0;
      const volumeBytes =
        usage.Volumes?.reduce(
          (
            total: number,
            volume: {
              UsageData?: {
                Size?: number;
              };
            }
          ) => total + (volume.UsageData?.Size ?? 0),
          0
        ) ?? 0;

      return {
        imagesBytes: imageBytes,
        volumesBytes: volumeBytes
      };
    },
    async getWorkspaceResourceCounts() {
      const [containers, volumes] = await Promise.all([
        docker.listContainers({
          all: true,
          filters: {
            label: ["sandpilot.kind=workspace"]
          }
        }),
        docker.listVolumes({
          filters: {
            label: ["sandpilot.kind=workspace-volume"]
          }
        })
      ]);

      return {
        containers: containers.length,
        volumes: volumes.Volumes?.length ?? 0
      };
    },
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
  workspaceImage,
  workspaceNetworkStatus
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

      if (dockerClient.getSystemUsage) {
        try {
          const usage = await dockerClient.getSystemUsage();
          const totalBytes = usage.imagesBytes + usage.volumesBytes;

          checks.push(
            totalBytes >= dockerUsageWarningBytes
              ? warning(
                  "docker-usage",
                  "Docker disk usage",
                  `Docker images and volumes are using ${formatBytes(totalBytes)} (${formatBytes(usage.imagesBytes)} images, ${formatBytes(usage.volumesBytes)} volumes).`,
                  "Review docker system df and remove unused Sandpilot workspaces or old images after confirming they are not needed."
                )
              : ok(
                  "docker-usage",
                  "Docker disk usage",
                  `Docker images and volumes are using ${formatBytes(totalBytes)}.`
                )
          );
        } catch (caught) {
          checks.push(
            warning(
              "docker-usage",
              "Docker disk usage",
              caught instanceof Error
                ? caught.message
                : "Docker disk usage could not be inspected.",
              "Run docker system df on the host to inspect Docker disk usage manually."
            )
          );
        }
      } else {
        checks.push(
          warning(
            "docker-usage",
            "Docker disk usage",
            "Docker disk usage inspection is not configured.",
            "Run the standard runner diagnostics service to inspect Docker disk usage."
          )
        );
      }

      if (dockerClient.getWorkspaceResourceCounts) {
        try {
          const resources = await dockerClient.getWorkspaceResourceCounts();
          const tooManyContainers =
            resources.containers >= workspaceContainerWarningCount;
          const tooManyVolumes = resources.volumes >= workspaceVolumeWarningCount;

          checks.push(
            tooManyContainers || tooManyVolumes
              ? warning(
                  "workspace-resources",
                  "Workspace resources",
                  `Found ${resources.containers} workspace containers and ${resources.volumes} workspace volumes.`,
                  "Delete stopped workspaces from the dashboard or inspect Sandpilot-owned Docker resources before manual cleanup."
                )
              : ok(
                  "workspace-resources",
                  "Workspace resources",
                  `Found ${resources.containers} workspace containers and ${resources.volumes} workspace volumes.`
                )
          );
        } catch (caught) {
          checks.push(
            warning(
              "workspace-resources",
              "Workspace resources",
              caught instanceof Error
                ? caught.message
                : "Workspace resources could not be inspected.",
              "Run docker ps -a and docker volume ls with Sandpilot labels or names to inspect resources manually."
            )
          );
        }
      } else {
        checks.push(
          warning(
            "workspace-resources",
            "Workspace resources",
            "Workspace resource inspection is not configured.",
            "Run the standard runner diagnostics service to inspect workspace containers and volumes."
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

      if (workspaceNetworkStatus) {
        checks.push(networkCheck(workspaceNetworkStatus()));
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
