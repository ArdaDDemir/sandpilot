import assert from "node:assert/strict";
import { test } from "node:test";
import type Docker from "dockerode";
import { parseAllowedHosts } from "./network-policy.js";
import { createWorkspaceNetwork, hideGrantUrls } from "./workspace-network.js";

const createNetwork = (allowedHosts: string, labels: Record<string, string> = {}) => {
  const open = new Set<string>();
  const filters: unknown[] = [];
  const network = createWorkspaceNetwork({
    allowedHosts: parseAllowedHosts(allowedHosts),
    docker: {
      getContainer: () => ({
        inspect: async () => ({ Config: { Labels: labels }, State: { Running: true } })
      }),
      async listContainers(options: { filters: unknown }) {
        filters.push(options.filters);
        return [{ Id: "running" }];
      }
    } as unknown as Docker,
    log: { info: () => undefined, warn: () => undefined },
    async openTunnel(containerId) {
      let close = () => undefined as void;
      const closed = new Promise<void>((resolve) => {
        close = () => {
          open.delete(containerId);
          resolve();
        };
      });
      open.add(containerId);
      return { close, closed, ready: Promise.resolve() };
    },
    secretsRoot: "secrets"
  });

  return { filters, network, open };
};

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("only a list of hosts takes the network away from new containers", () => {
  assert.deepEqual(createNetwork("").network.containers.containerOptions(), {});

  const options = createNetwork("default").network.containers.containerOptions();
  assert.equal(options.HostConfig?.NetworkMode, "none");
  assert.equal(options.Labels?.["sandpilot.network"], "limited");
  assert.ok(options.Env?.includes("HTTPS_PROXY=http://127.0.0.1:47800"));
});

test("a limited container is connected also after the limit was removed", async () => {
  const limited = createNetwork("", { "sandpilot.network": "limited" });
  await limited.network.containers.started("a");
  assert.deepEqual([...limited.open], ["a"]);
  limited.network.containers.forget("a");
  await settle();
  assert.equal(limited.open.size, 0);

  const other = createNetwork("default");
  await other.network.containers.started("a");
  assert.equal(other.open.size, 0);
});

test("after a restart the runner connects its own limited containers", async () => {
  const { filters, network, open } = createNetwork("default");
  await network.resume();

  assert.deepEqual([...open], ["running"]);
  assert.match(
    JSON.stringify(filters),
    /sandpilot\.network=limited.*sandpilot\.runner=[0-9a-f]{16}/
  );
});

test("access to a model ends when it is released", async () => {
  const { network, open } = createNetwork("");
  const access = await network.openModelAccess("a", {
    apiKey: "real-key",
    modelProvider: "anthropic"
  });

  assert.match(access.baseUrl, /^http:\/\/127\.0\.0\.1:47800\/grant\/[\w-]{43}$/);
  assert.equal(open.size, 1);
  access.release();
  await settle();
  assert.equal(open.size, 0);
});

test("Git gets an address instead of the token, and only for GitHub", async () => {
  const { network, open } = createNetwork("");
  const run = (remoteUrl: string) =>
    network.withGitHubAccess(
      { authHeader: "Authorization: Basic secret", containerId: "a", remoteUrl, write: true },
      async (env) => ({ env, open: open.size })
    );
  const gitHub = await run("https://github.com/octocat/app.git");

  assert.equal(gitHub.open, 1);
  assert.ok(gitHub.env.includes("GIT_CONFIG_VALUE_0=https://github.com/"));
  assert.equal(JSON.stringify(gitHub.env).includes("secret"), false);
  await settle();
  assert.equal(open.size, 0);

  assert.deepEqual(await run("https://git.example.com/octocat/app.git"), { env: [], open: 0 });
  assert.equal(
    hideGrantUrls("http://127.0.0.1:47800/grant/a_b-C/octocat/app"),
    "https://github.com/octocat/app"
  );
});
