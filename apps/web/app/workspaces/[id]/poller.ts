/**
 * Repeats a task for as long as it returns the time until the next run. A poke runs it
 * again, at the latest after that time.
 */
export const createPoller = (run: () => Promise<number | null>) => {
  let due = Infinity;
  let isRunning = false;
  let isStopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const poke = (delay = 0) => {
    const wanted = Date.now() + delay;

    if (isStopped || wanted >= due) {
      return;
    }

    due = wanted;
    clearTimeout(timer);

    // A run in progress may have read the state before it changed, so another one follows.
    if (!isRunning) {
      timer = setTimeout(() => void work(), delay);
    }
  };

  const work = async () => {
    due = Infinity;
    isRunning = true;
    const next = await run().catch(() => null);
    isRunning = false;

    if (due !== Infinity) {
      const delay = Math.max(0, due - Date.now());
      due = Infinity;
      poke(delay);
    }

    if (next !== null) {
      poke(next);
    }
  };

  return {
    poke,
    stop: () => {
      isStopped = true;
      clearTimeout(timer);
    }
  };
};
