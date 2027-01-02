import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { validateAllowedHosts } from "@sandpilot/shared";
import { allowedHostsFrom, type AllowedHosts } from "./network-policy.js";

const containerIdPattern = /^[\w-]{1,128}$/;

/**
 * Keeps the list of each workspace that has its own. The others use the list of the
 * operator, which is null when there is no limit.
 */
export const createHostLists = ({
  directory,
  log,
  operatorHosts
}: {
  directory: string;
  log: { warn(details: object, message: string): void };
  operatorHosts: AllowedHosts | null;
}) => {
  const lists = new Map<string, AllowedHosts>();

  const fileOf = (containerId: string) => {
    if (!containerIdPattern.test(containerId)) {
      throw new Error("The container id is not valid");
    }

    return join(directory, `${containerId}.json`);
  };

  return {
    allowedHostsFor: (containerId: string) => lists.get(containerId) ?? operatorHosts,
    /** `isRequired` is true when the workspace was created with its own list. */
    async load(containerId: string, isRequired: boolean) {
      if (lists.has(containerId)) {
        return;
      }

      try {
        const parsed = validateAllowedHosts(
          JSON.parse(await readFile(fileOf(containerId), "utf8"))
        );

        if (!parsed.ok) {
          throw new Error(parsed.error);
        }

        lists.set(containerId, allowedHostsFrom(parsed.allowedHosts));
      } catch (error) {
        const isMissing = (error as NodeJS.ErrnoException).code === "ENOENT";

        if (isMissing && !isRequired) {
          return;
        }

        // A lost list must not open the network.
        lists.set(containerId, allowedHostsFrom([]));
        log.warn(
          { containerId, reason: error instanceof Error ? error.message : "unknown" },
          "the allowed hosts of a workspace could not be read, so it reaches none"
        );
      }
    },
    async save(containerId: string, entries: string[]) {
      const file = fileOf(containerId);
      const temporary = `${file}.${randomUUID()}.tmp`;

      await mkdir(directory, { mode: 0o700, recursive: true });
      await writeFile(temporary, JSON.stringify(entries), { mode: 0o600 });
      await rename(temporary, file);
      lists.set(containerId, allowedHostsFrom(entries));
    },
    async remove(containerId: string) {
      lists.delete(containerId);
      await rm(fileOf(containerId), { force: true });
    }
  };
};
