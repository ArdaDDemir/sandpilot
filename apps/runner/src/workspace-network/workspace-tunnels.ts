import type { Duplex } from "node:stream";
import type { Tunnel } from "./tunnel.js";

export type OpenTunnel = (
  containerId: string,
  onConnection: (connection: Duplex) => void
) => Promise<Tunnel>;

type Entry = {
  holds: number;
  permanent: boolean;
  timer: NodeJS.Timeout | null;
  tunnel: Promise<Tunnel> | null;
};

const maxRetryMs = 30_000;

/** Opens one tunnel for each container that needs it, and opens it again when it breaks. */
export const createWorkspaceTunnels = ({
  firstRetryMs = 500,
  isContainerRunning,
  onConnection,
  openTunnel
}: {
  firstRetryMs?: number;
  /** Null when the container does not exist any more. */
  isContainerRunning: (containerId: string) => Promise<boolean | null>;
  onConnection: (connection: Duplex, containerId: string) => void;
  openTunnel: OpenTunnel;
}) => {
  const entries = new Map<string, Entry>();

  const isNeeded = (entry: Entry) => entry.permanent || entry.holds > 0;

  const entryFor = (containerId: string) => {
    const entry = entries.get(containerId) ?? {
      holds: 0,
      permanent: false,
      timer: null,
      tunnel: null
    };

    entries.set(containerId, entry);
    return entry;
  };

  const connect = (containerId: string, entry: Entry): Promise<Tunnel> => {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }

    entry.tunnel ??= openTunnel(containerId, (connection) =>
      onConnection(connection, containerId)
    ).then(
      (tunnel) => {
        void tunnel.closed.then(() => {
          entry.tunnel = null;
          reconnect(containerId, entry, firstRetryMs);
        });
        return tunnel;
      },
      (error: unknown) => {
        entry.tunnel = null;
        throw error;
      }
    );

    return entry.tunnel;
  };

  const reconnect = (containerId: string, entry: Entry, delayMs: number) => {
    if (!isNeeded(entry) || entry.timer || entry.tunnel) {
      return;
    }

    entry.timer = setTimeout(() => {
      entry.timer = null;
      void (async () => {
        const isRunning = await isContainerRunning(containerId);

        if (isRunning === null) {
          entry.permanent = false;
          closeUnused(containerId, entry);
        } else if (!isRunning) {
          throw new Error("The workspace is not running");
        } else if (isNeeded(entry)) {
          await connect(containerId, entry);
        }
      })().catch(() => {
        reconnect(containerId, entry, Math.min(delayMs * 2, maxRetryMs));
      });
    }, delayMs);
    entry.timer.unref();
  };

  const closeUnused = (containerId: string, entry: Entry) => {
    if (isNeeded(entry)) {
      return;
    }

    if (entry.timer) {
      clearTimeout(entry.timer);
    }

    entries.delete(containerId);
    void entry.tunnel?.then((tunnel) => tunnel.close()).catch(() => undefined);
  };

  return {
    /** Keeps a tunnel open until the returned function is called. */
    async hold(containerId: string) {
      const entry = entryFor(containerId);
      let held = true;
      const release = () => {
        if (held) {
          held = false;
          entry.holds -= 1;
          closeUnused(containerId, entry);
        }
      };

      entry.holds += 1;

      try {
        await connect(containerId, entry);
      } catch (error) {
        release();
        throw error;
      }

      return release;
    },
    isKept: (containerId: string) => entries.get(containerId)?.permanent === true,
    /** Keeps a tunnel open for as long as the container runs. */
    async keep(containerId: string) {
      const entry = entryFor(containerId);
      entry.permanent = true;

      try {
        await connect(containerId, entry);
      } catch (error) {
        reconnect(containerId, entry, firstRetryMs);
        throw error;
      }
    },
    /** For a container that is being deleted. */
    forget(containerId: string) {
      const entry = entries.get(containerId);

      if (entry) {
        entry.permanent = false;
        closeUnused(containerId, entry);
      }
    }
  };
};
