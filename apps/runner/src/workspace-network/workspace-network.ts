import Docker from "dockerode";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import {
  parseGitHubRemote,
  type AgentCredential,
  type AgentModelProvider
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
import type { AllowedHosts } from "./network-policy.js";
import { createWorkspaceTunnels, type OpenTunnel } from "./workspace-tunnels.js";

const networkLabel = "sandpilot.network";
const runnerLabel = "sandpilot.runner";
const limitedNetwork = "limited";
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
  /** Settings for a new container. */
  containerOptions(): {
    Env?: string[];
    HostConfig?: Docker.HostConfig;
    Labels?: Record<string, string>;
  };
  forget(containerId: string): void;
  /** Connects a limited container. Does nothing for the others. */
  started(containerId: string): Promise<void>;
};

export type WorkspaceNetwork = {
  containers: ContainerNetwork;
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
  const blockedHosts = new Set<string>();
  // Two installations can share one Docker daemon.
  const runnerId = createHash("sha256").update(resolve(secretsRoot)).digest("hex").slice(0, 16);

  const gateway = createWorkspaceGateway({
    allowedHosts,
    grants,
    isLimited: (containerId) => tunnels.isKept(containerId),
    onBlocked(containerId, host) {
      if (host.length > maxHostNameLength || blockedHosts.has(host)) {
        return;
      }

      const [oldest] = blockedHosts;

      if (oldest !== undefined && blockedHosts.size >= maxBlockedHosts) {
        blockedHosts.delete(oldest);
      }

      blockedHosts.add(host);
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

  return {
    containers: {
      containerOptions() {
        if (!allowedHosts) {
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
          Labels: { [networkLabel]: limitedNetwork, [runnerLabel]: runnerId }
        };
      },
      forget: tunnels.forget,
      async started(containerId) {
        const { Config } = await docker.getContainer(containerId).inspect();

        if (Config.Labels?.[networkLabel] === limitedNetwork) {
          await tunnels.keep(containerId);
        }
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
        running.map(async ({ Id }) => {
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
      blockedHosts: [...blockedHosts]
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
