import Docker from "dockerode";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import {
  parseGitHubRemote,
  validateAllowedHosts,
  type AgentCredential,
  type AgentModelProvider,
  type RpcResult,
  type WorkspaceNetworkResponse
} from "@sandpilot/shared";
import { gatewayUrl, openContainerTunnel } from "./container-tunnel.js";
import { createWorkspaceGateway } from "./gateway.js";
import {
  createGrantStore,
  gitHubGrant,
  grantPathPrefix,
  modelGrant,
  modelUpstreams,
  type ModelUpstream
} from "./grants.js";
import { createHostLists } from "./host-lists.js";
import type { AllowedHosts } from "./network-policy.js";
import { createWorkspaceTunnels, type OpenTunnel } from "./workspace-tunnels.js";

const networkLabel = "sandpilot.network";
const runnerLabel = "sandpilot.runner";
const limitedNetwork = "limited";
const listLabel = "sandpilot.network.list";
const ownList = "workspace";
const maxBlockedHosts = 20;
const maxHostNameLength = 253;

/** Gives access for as long as it is not released. */
export type ModelAccess = { baseUrl: string; release: () => void };

export type OpenModelAccess = (
  containerId: string,
  credential: AgentCredential
) => Promise<ModelAccess>;

/** Runs Git with access to one GitHub repository. `env` never contains the token. */
export type WithGitHubAccess = <Result>(
  input: {
    authHeader?: string | null;
    containerId: string;
    remoteUrl: string | null;
    write: boolean;
  },
  run: (env: string[]) => Promise<Result>
) => Promise<Result>;

export type WorkspaceNetworkStatus = {
  /** Null when new workspaces are not limited. */
  allowedHosts: number | null;
  blockedHosts: string[];
};

export type ContainerNetwork = {
  /** Settings for a new container. Without a list, the setting of the operator applies. */
  containerOptions(allowedHosts: string[] | null): {
    Env?: string[];
    HostConfig?: Docker.HostConfig;
    Labels?: Record<string, string>;
  };
  /** Stores the list of a container that does not run yet. */
  created(containerId: string, allowedHosts: string[] | null): Promise<void>;
  forget(containerId: string): Promise<void>;
  /** Connects a limited container. Does nothing for the others. */
  started(containerId: string): Promise<void>;
};

export type WorkspaceNetwork = {
  change(
    containerId: string,
    allowedHosts: string[]
  ): Promise<RpcResult<WorkspaceNetworkResponse>>;
  containers: ContainerNetwork;
  inspect(containerId: string): Promise<RpcResult<WorkspaceNetworkResponse>>;
  openModelAccess: OpenModelAccess;
  /** Connects the limited containers that are already running. */
  resume(): Promise<void>;
  status(): WorkspaceNetworkStatus;
  withGitHubAccess: WithGitHubAccess;
};

const proxyVariables = ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"];
const directHosts = "localhost,127.0.0.1,::1";

/** Git prints the address it used, which is of no use to the reader. */
export const hideGrantUrls = (output: string) =>
  output.replace(
    new RegExp(`${gatewayUrl.replaceAll(".", "\\.")}${grantPathPrefix}[\\w-]+/`, "g"),
    "https://github.com/"
  );

const statusCodeOf = (error: unknown) => (error as { statusCode?: number }).statusCode;

export const createWorkspaceNetwork = ({
  allowedHosts,
  docker = new Docker(),
  gitHubOrigin,
  log,
  openTunnel = (containerId, onConnection) =>
    openContainerTunnel(docker, containerId, onConnection),
  secretsRoot,
  upstreams = modelUpstreams
}: {
  allowedHosts: AllowedHosts | null;
  docker?: Docker;
  gitHubOrigin?: string;
  log: { info(details: object, message: string): void; warn(details: object, message: string): void };
  openTunnel?: OpenTunnel;
  secretsRoot: string;
  upstreams?: Record<AgentModelProvider, ModelUpstream>;
}): WorkspaceNetwork => {
  const grants = createGrantStore();
  const hostLists = createHostLists({
    directory: join(secretsRoot, "workspace-networks"),
    log,
    operatorHosts: allowedHosts
  });
  const blockedHosts = new Map<string, Set<string>>();
  // Two installations can share one Docker daemon.
  const runnerId = createHash("sha256").update(resolve(secretsRoot)).digest("hex").slice(0, 16);

  const gateway = createWorkspaceGateway({
    allowedHostsFor: hostLists.allowedHostsFor,
    grants,
    isLimited: (containerId) => tunnels.isKept(containerId),
    onBlocked(containerId, host) {
      const blocked = blockedHosts.get(containerId) ?? new Set();

      if (host.length > maxHostNameLength || blocked.has(host)) {
        return;
      }

      const [oldest] = blocked;

      if (oldest !== undefined && blocked.size >= maxBlockedHosts) {
        blocked.delete(oldest);
      }

      blocked.add(host);
      blockedHosts.set(containerId, blocked);
      log.info({ containerId, host }, "workspace connection blocked");
    }
  });
  const tunnels = createWorkspaceTunnels({
    async isContainerRunning(containerId) {
      try {
        const { State } = await docker.getContainer(containerId).inspect();
        return State.Running;
      } catch (error) {
        if (statusCodeOf(error) === 404) {
          return null;
        }

        throw error;
      }
    },
    onConnection: gateway.accept,
    openTunnel
  });

  const isLimited = (labels: Record<string, string> | undefined) =>
    labels?.[networkLabel] === limitedNetwork;

  const readLimit = async (containerId: string) => {
    const { Config } = await docker.getContainer(containerId).inspect();

    if (isLimited(Config.Labels)) {
      await hostLists.load(containerId, Config.Labels?.[listLabel] === ownList);
      return true;
    }

    return false;
  };

  const describe = (containerId: string): WorkspaceNetworkResponse => ({
    allowedHosts: hostLists.allowedHostsFor(containerId)?.entries ?? null,
    blockedHosts: [...(blockedHosts.get(containerId) ?? [])],
    isLimited: true
  });

  const toError = (error: unknown) => ({
    error: {
      code:
        statusCodeOf(error) === 404
          ? ("DOCKER_CONTAINER_NOT_FOUND" as const)
          : ("DOCKER_OPERATION_FAILED" as const),
      message:
        statusCodeOf(error) === 404
          ? "Workspace container was not found"
          : error instanceof Error
            ? error.message
            : "The workspace network could not be read"
    }
  });

  return {
    async change(containerId, entries) {
      const parsed = validateAllowedHosts(entries);

      if (!parsed.ok) {
        return { error: { code: "INVALID_ALLOWED_HOSTS", message: parsed.error } };
      }

      try {
        if (!(await readLimit(containerId))) {
          return {
            error: {
              code: "WORKSPACE_NOT_LIMITED",
              message:
                "This workspace has its own network. Create a new one to limit which hosts it reaches."
            }
          };
        }

        await hostLists.save(containerId, parsed.allowedHosts);
        const blocked = blockedHosts.get(containerId);

        for (const host of blocked ?? []) {
          if (hostLists.allowedHostsFor(containerId)?.includes(host)) {
            blocked?.delete(host);
          }
        }

        return describe(containerId);
      } catch (error) {
        return toError(error);
      }
    },
    containers: {
      containerOptions(ownHosts) {
        if (!allowedHosts && !ownHosts) {
          return {};
        }

        return {
          Env: [
            ...proxyVariables.map((name) => `${name}=${gatewayUrl}`),
            `NO_PROXY=${directHosts}`,
            `no_proxy=${directHosts}`,
            "NODE_USE_ENV_PROXY=1"
          ],
          // Without a network interface, no program can go around the proxy.
          HostConfig: { NetworkMode: "none" },
          Labels: {
            [networkLabel]: limitedNetwork,
            [runnerLabel]: runnerId,
            ...(ownHosts ? { [listLabel]: ownList } : {})
          }
        };
      },
      async created(containerId, ownHosts) {
        if (ownHosts) {
          await hostLists.save(containerId, ownHosts);
        }
      },
      async forget(containerId) {
        tunnels.forget(containerId);
        blockedHosts.delete(containerId);
        await hostLists.remove(containerId);
      },
      async started(containerId) {
        if (await readLimit(containerId)) {
          await tunnels.keep(containerId);
        }
      }
    },
    async inspect(containerId) {
      try {
        return (await readLimit(containerId))
          ? describe(containerId)
          : { allowedHosts: null, blockedHosts: [], isLimited: false };
      } catch (error) {
        return toError(error);
      }
    },
    async openModelAccess(containerId, { apiKey, modelProvider }) {
      const releaseTunnel = await tunnels.hold(containerId);
      const grant = grants.add(
        modelGrant({ apiKey, containerId, upstream: upstreams[modelProvider] })
      );

      return {
        baseUrl: `${gatewayUrl}${grant.path}`,
        release() {
          grant.revoke();
          releaseTunnel();
        }
      };
    },
    async resume() {
      const running = await docker.listContainers({
        filters: {
          label: [`${networkLabel}=${limitedNetwork}`, `${runnerLabel}=${runnerId}`]
        }
      });

      await Promise.all(
        running.map(async ({ Id, Labels }) => {
          await hostLists.load(Id, Labels?.[listLabel] === ownList);

          try {
            await tunnels.keep(Id);
          } catch (error) {
            log.warn(
              { containerId: Id, reason: error instanceof Error ? error.message : "unknown" },
              "workspace network is not connected, trying again"
            );
          }
        })
      );
    },
    status: () => ({
      allowedHosts: allowedHosts?.size ?? null,
      blockedHosts: [
        ...new Set([...blockedHosts.values()].flatMap((hosts) => [...hosts]))
      ].slice(-maxBlockedHosts)
    }),
    async withGitHubAccess({ authHeader, containerId, remoteUrl, write }, run) {
      const repository = authHeader && remoteUrl ? parseGitHubRemote(remoteUrl) : null;

      if (!authHeader || !repository) {
        return run([]);
      }

      const releaseTunnel = await tunnels.hold(containerId);
      const grant = grants.add(
        gitHubGrant({ authHeader, containerId, origin: gitHubOrigin, repository, write })
      );

      try {
        return await run([
          "GIT_CONFIG_COUNT=1",
          `GIT_CONFIG_KEY_0=url.${gatewayUrl}${grant.path}/.insteadOf`,
          "GIT_CONFIG_VALUE_0=https://github.com/",
          // A proxy of the workspace cannot reach the gateway.
          `NO_PROXY=${directHosts}`,
          `no_proxy=${directHosts}`
        ]);
      } finally {
        grant.revoke();
        releaseTunnel();
      }
    }
  };
};
