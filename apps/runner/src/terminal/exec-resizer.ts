const maxAttempts = 10;
const defaultRetryDelayMs = 50;

type ResizableExec = {
  resize(size: { h: number; w: number }): Promise<unknown>;
};

/**
 * Docker can report an exec as "not started" just after its stream opens, and
 * refuses to resize one that has ended. Neither may take the runner down, so
 * the latest size is retried briefly and then dropped.
 */
export const createExecResizer = (
  exec: ResizableExec,
  retryDelayMs = defaultRetryDelayMs
) => {
  let latest = 0;

  return async (cols: number, rows: number): Promise<void> => {
    const request = ++latest;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        await exec.resize({ h: rows, w: cols });
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }

      if (request !== latest) {
        return;
      }
    }
  };
};
