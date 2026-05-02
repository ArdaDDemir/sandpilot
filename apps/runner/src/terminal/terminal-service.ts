export type DockerTerminalSession = {
  close(): void;
  resize(cols: number, rows: number): void;
  write(data: string): void;
};

export type DockerTerminalClient = {
  openShell(input: {
    command: string[];
    containerId: string;
    onClose: () => void;
    onData: (data: string) => void;
    user: string;
    workingDir: string;
  }): Promise<DockerTerminalSession>;
};

export type TerminalSession = DockerTerminalSession;

export type TerminalService = {
  openTerminal(input: {
    containerId: string;
    onClose?: () => void;
    onData: (data: string) => void;
  }): Promise<TerminalSession>;
};

export const createTerminalService = ({
  dockerClient
}: {
  dockerClient: DockerTerminalClient;
}): TerminalService => {
  return {
    async openTerminal({ containerId, onClose = () => undefined, onData }) {
      return dockerClient.openShell({
        command: ["/bin/bash"],
        containerId,
        onClose,
        onData,
        user: "agent",
        workingDir: "/workspace"
      });
    }
  };
};

