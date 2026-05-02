import Docker from "dockerode";
import type { WorkspaceStatus } from "@sandpilot/shared";
import type { WorkspaceDockerNames } from "./docker-names.js";

export type DockerWorkspaceClient = {
  createWorkspaceContainer(input: {
    image: string;
    names: WorkspaceDockerNames;
    workspaceId: string;
  }): Promise<{
    containerId: string;
    volumeName: string;
  }>;
  inspectContainer(containerId: string): Promise<WorkspaceStatus>;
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
  return {
    async createWorkspaceContainer({ image, names, workspaceId }) {
      await docker.createVolume({
        Labels: {
          "sandpilot.kind": "workspace-volume",
          "sandpilot.workspaceId": workspaceId
        },
        Name: names.volumeName
      });

      const container = await docker.createContainer({
        Cmd: ["sleep", "infinity"],
        HostConfig: {
          Mounts: [
            {
              Source: names.volumeName,
              Target: "/workspace",
              Type: "volume"
            }
          ]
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
    async inspectContainer(containerId) {
      const inspect = await docker.getContainer(containerId).inspect();
      return mapContainerStatus(inspect);
    },
    async startContainer(containerId) {
      await docker.getContainer(containerId).start();
    },
    async stopContainer(containerId) {
      await docker.getContainer(containerId).stop();
    }
  };
};

