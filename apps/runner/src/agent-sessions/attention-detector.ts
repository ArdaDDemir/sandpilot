type AttentionDetectorOptions = {
  /** Shorter bursts are echoed typing, a redraw or a quick answer. */
  minimumWorkMs?: number;
  onAttention: () => void;
  /** True when the agent got its first task with the start. */
  prompted?: boolean;
  /** Working agents redraw a timer or a spinner at least once a second. */
  quietMs?: number;
};

/**
 * Agents have no common way to say that they finished or that they wait for an answer.
 * In both cases a terminal agent stops printing, so this reports output that kept coming
 * for a while after the last key press and then stopped.
 */
export const createAttentionDetector = ({
  minimumWorkMs = 3_000,
  onAttention,
  prompted = false,
  quietMs = 5_000
}: AttentionDetectorOptions) => {
  let isPrompted = prompted;
  let lastOutputAt = 0;
  let timer: NodeJS.Timeout | null = null;
  let workingSince = 0;

  const stop = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    input(data: string) {
      // What an agent prints while it starts is not work.
      isPrompted ||= /[\r\n]/.test(data);
      workingSince = Date.now();
    },
    output() {
      if (!isPrompted) {
        return;
      }

      lastOutputAt = Date.now();

      if (timer) {
        clearTimeout(timer);
      } else {
        workingSince = lastOutputAt;
      }

      timer = setTimeout(() => {
        timer = null;

        if (lastOutputAt - workingSince >= minimumWorkMs) {
          onAttention();
        }
      }, quietMs);
      timer.unref();
    },
    stop
  };
};
