import type { ListeningPort, PreviewPortCard } from "@sandpilot/shared";

export type PreviewRow = {
  isRunning: boolean;
  port: number;
  /** Null until the user opens the port. */
  preview: PreviewPortCard | null;
  program: string | null;
  worktree: string | null;
};

/** Running servers, and opened ports whose server has stopped. Null means not known. */
export const previewRowsFrom = (
  ports: ListeningPort[] | null,
  previews: PreviewPortCard[]
): PreviewRow[] => {
  const running = ports ?? [];
  const previewOf = (port: number) =>
    previews.find(({ internalPort }) => internalPort === port) ?? null;

  return [
    ...running.map(({ port, program, worktree }) => ({
      isRunning: true,
      port,
      preview: previewOf(port),
      program,
      worktree
    })),
    ...previews
      .filter(({ internalPort }) => !running.some(({ port }) => port === internalPort))
      .map((preview) => ({
        // Without the list, the state from when the port was opened is the best guess.
        isRunning: ports === null && preview.status === "RUNNING",
        port: preview.internalPort,
        preview,
        program: null,
        worktree: null
      }))
  ].sort((left, right) => left.port - right.port);
};
