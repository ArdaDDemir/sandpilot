import Docker from "dockerode";
import { PassThrough } from "node:stream";
import type { WorkspaceStatus } from "@sandpilot/shared";
import { parseGitBranchName } from "@sandpilot/shared";
import {
  isSandpilotWorkspaceContainerName,
  isSandpilotWorkspaceVolumeName,
  type WorkspaceDockerNames
} from "./docker-names.js";

export type DockerWorkspaceClient = {
  cloneRepository(input: {
    containerId: string;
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

export const createDockerWorkspaceClient = (
  docker = new Docker()
): DockerWorkspaceClient => {
  const runContainerCommand = async (
    containerId: string,
    command: string[]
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
    async cloneRepository({ containerId, repoUrl }) {
      const result = await runContainerCommand(containerId, [
        "git",
        "clone",
        repoUrl,
        "."
      ]);

      if (result.exitCode !== 0) {
        throw new Error("git clone failed");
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
          Target: "/home/agent/.codex",
          Type: "bind"
        });
      }

      const container = await docker.createContainer({
        Cmd: ["sleep", "infinity"],
        HostConfig: {
          Mounts: mounts
        },
        Image: image,
        Labels: {
          "sandpilot.kind": "workspace",
          "sandpilot.workspaceId": workspaceId
        },
        name: names.containerName,
        OpenStdin: true,
        Tty: true,
        WorkingDir: "/workspace"
      });

      await container.start();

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

        if (inspect.State?.Running) {
          await container.stop();
        }

        await container.remove({
          force: true
        });
        containerRemoved = true;
      } catch (error) {
        const statusCode = (error as { statusCode?: number }).statusCode;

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
          const statusCode = (error as { statusCode?: number }).statusCode;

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
      await docker.getContainer(containerId).start();
    },
    async stopContainer(containerId) {
      await docker.getContainer(containerId).stop();
    }
  };
};
