import Docker from "dockerode";
import { PassThrough } from "node:stream";
import type { WorkspaceStatus } from "@sandpilot/shared";
import { parseGitBranchName } from "@sandpilot/shared";
import { sanitizeGitOutput } from "../workspace-git/git-service.js";
import type {
  ContainerNetwork,
  WithGitHubAccess
} from "../workspace-network/workspace-network.js";
import {
  isSandpilotWorkspaceContainerName,
  isSandpilotWorkspaceVolumeName,
  type WorkspaceDockerNames
} from "./docker-names.js";

export type DockerWorkspaceClient = {
  cloneRepository(input: {
    containerId: string;
    gitAuthHeader?: string | null;
    repoUrl: string;
  }): Promise<void>;
  createWorkspaceContainer(input: {
    codexSecretHostDir?: string;
    image: string;
    names: WorkspaceDockerNames;
    workspaceId: string;
  }): Promise<{
    containerId: string;
    volumeName: string;
  }>;
  deleteWorkspace(input: {
    containerName: string;
    removeVolume: boolean;
    volumeName: string | null;
  }): Promise<{
    containerRemoved: boolean;
    volumeRemoved: boolean;
  }>;
  detectCurrentBranch(containerId: string): Promise<string | null>;
  inspectContainer(containerId: string): Promise<WorkspaceStatus>;
  isWorkspaceEmpty(containerId: string): Promise<boolean>;
  startContainer(containerId: string): Promise<void>;
  stopContainer(containerId: string): Promise<void>;
};

const mapContainerStatus = (inspect: Docker.ContainerInspectInfo): WorkspaceStatus => {
  if (inspect.State?.Running) {
    return "RUNNING";
  }

  if (inspect.State?.Status === "created" || inspect.State?.Status === "exited") {
    return "STOPPED";
  }

  if (inspect.State?.Status === "dead") {
    return "ERROR";
  }

  return "STOPPED";
};

const dockerStatusCode = (error: unknown) =>
  (error as { statusCode?: number }).statusCode;

const codexCredentialMountTarget = "/home/agent/.sandpilot/provider-auth/codex";

const positiveNumber = (value: string | undefined) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

export const createWorkspaceHostLimits = (
  env: Record<string, string | undefined> = process.env
): Docker.HostConfig => {
  const memoryMb = positiveNumber(env.SANDPILOT_WORKSPACE_MEMORY_MB);
  const cpus = positiveNumber(env.SANDPILOT_WORKSPACE_CPUS);

  return {
    // Reaps processes orphaned by closed terminals and agent sessions.
    Init: true,
    PidsLimit: 2048,
    SecurityOpt: ["no-new-privileges"],
    ...(memoryMb ? { Memory: Math.round(memoryMb * 1024 * 1024) } : {}),
    ...(cpus ? { NanoCpus: Math.round(cpus * 1e9) } : {})
  };
};

export const createDockerWorkspaceClient = (
  network: { containers: ContainerNetwork; withGitHubAccess: WithGitHubAccess },
  docker = new Docker()
): DockerWorkspaceClient => {
  const runContainerCommand = async (
    containerId: string,
    command: string[],
    env: string[] = []
  ): Promise<{
    exitCode: number;
    stdout: string;
    stderr: string;
  }> => {
    const container = docker.getContainer(containerId);
    const exec = await container.exec({
      AttachStderr: true,
      AttachStdout: true,
      Cmd: command,
      Env: env,
      Tty: false,
      User: "agent",
      WorkingDir: "/workspace"
    });
    const stream = await exec.start({
      Detach: false,
      Tty: false
    });
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
    docker.modem.demuxStream(stream, stdout, stderr);

    await new Promise<void>((resolve, reject) => {
      stream.on("end", resolve);
      stream.on("error", reject);
    });

    const inspect = await exec.inspect();

    return {
      exitCode: inspect.ExitCode ?? 1,
      stdout: Buffer.concat(stdoutChunks).toString("utf8"),
      stderr: Buffer.concat(stderrChunks).toString("utf8")
    };
  };

  return {
    async cloneRepository({ containerId, gitAuthHeader, repoUrl }) {
      const result = await network.withGitHubAccess(
        { authHeader: gitAuthHeader, containerId, remoteUrl: repoUrl, write: false },
        (env) =>
          runContainerCommand(
            containerId,
            ["git", "clone", repoUrl, "."],
            ["GIT_TERMINAL_PROMPT=0", ...env]
          )
      );

      if (result.exitCode !== 0) {
        const message = sanitizeGitOutput(
          (result.stderr || result.stdout || "git clone failed").trim()
        );
        throw new Error(message || "git clone failed");
      }
    },
    async createWorkspaceContainer({ codexSecretHostDir, image, names, workspaceId }) {
      await docker.createVolume({
        Labels: {
          "sandpilot.kind": "workspace-volume",
          "sandpilot.workspaceId": workspaceId
        },
        Name: names.volumeName
      });

      const mounts: Docker.MountSettings[] = [
        {
          Source: names.volumeName,
          Target: "/workspace",
          Type: "volume"
        }
      ];

      if (codexSecretHostDir) {
        mounts.push({
          ReadOnly: true,
          Source: codexSecretHostDir,
          Target: codexCredentialMountTarget,
          Type: "bind"
        });
      }

      const networkOptions = network.containers.containerOptions();
      const container = await docker.createContainer({
        Cmd: ["sleep", "infinity"],
        Env: networkOptions.Env,
        HostConfig: {
          ...createWorkspaceHostLimits(),
          ...networkOptions.HostConfig,
          Mounts: mounts
        },
        Image: image,
        Labels: {
          ...networkOptions.Labels,
          "sandpilot.kind": "workspace",
          "sandpilot.workspaceId": workspaceId
        },
        name: names.containerName,
        OpenStdin: true,
        Tty: true,
        WorkingDir: "/workspace"
      });

      await container.start();

      try {
        await network.containers.started(container.id);
      } catch (error) {
        network.containers.forget(container.id);
        await container.remove({ force: true });
        await docker.getVolume(names.volumeName).remove();
        throw error;
      }

      return {
        containerId: container.id,
        volumeName: names.volumeName
      };
    },
    async deleteWorkspace({ containerName, removeVolume, volumeName }) {
      if (!isSandpilotWorkspaceContainerName(containerName)) {
        throw new Error("Refusing to remove a non-Sandpilot workspace container");
      }

      if (
        removeVolume &&
        volumeName &&
        !isSandpilotWorkspaceVolumeName(volumeName)
      ) {
        throw new Error("Refusing to remove a non-Sandpilot workspace volume");
      }

      let containerRemoved = false;
      let volumeRemoved = false;
      const container = docker.getContainer(containerName);

      try {
        const inspect = await container.inspect();
        network.containers.forget(inspect.Id);

        if (inspect.State?.Running) {
          try {
            await container.stop();
          } catch (error) {
            if (dockerStatusCode(error) !== 304 && dockerStatusCode(error) !== 404) {
              throw error;
            }
          }
        }

        await container.remove({
          force: true
        });
        containerRemoved = true;
      } catch (error) {
        const statusCode = dockerStatusCode(error);

        if (statusCode !== 404) {
          throw error;
        }
      }

      if (removeVolume && volumeName) {
        const volume = docker.getVolume(volumeName);

        try {
          await volume.remove();
          volumeRemoved = true;
        } catch (error) {
          const statusCode = dockerStatusCode(error);

          if (statusCode !== 404) {
            throw error;
          }
        }
      }

      return {
        containerRemoved,
        volumeRemoved
      };
    },
    async detectCurrentBranch(containerId) {
      const result = await runContainerCommand(containerId, [
        "git",
        "branch",
        "--show-current"
      ]);

      if (result.exitCode !== 0) {
        return null;
      }

      return parseGitBranchName(result.stdout);
    },
    async inspectContainer(containerId) {
      const inspect = await docker.getContainer(containerId).inspect();
      return mapContainerStatus(inspect);
    },
    async isWorkspaceEmpty(containerId) {
      const result = await runContainerCommand(containerId, [
        "find",
        "/workspace",
        "-mindepth",
        "1",
        "-maxdepth",
        "1",
        "-print",
        "-quit"
      ]);

      if (result.exitCode !== 0) {
        throw new Error("Unable to inspect /workspace");
      }

      return result.stdout.trim().length === 0;
    },
    async startContainer(containerId) {
      try {
        await docker.getContainer(containerId).start();
      } catch (error) {
        if (dockerStatusCode(error) !== 304) {
          throw error;
        }
      }

      await network.containers.started(containerId);
    },
    async stopContainer(containerId) {
      try {
        await docker.getContainer(containerId).stop();
      } catch (error) {
        if (dockerStatusCode(error) !== 304) {
          throw error;
        }
      }
    }
  };
};
