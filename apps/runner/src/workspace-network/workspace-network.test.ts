import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { duplexPair, type Duplex } from "node:stream";
import { buffer } from "node:stream/consumers";
import type Docker from "dockerode";
import { parseAllowedHosts } from "./network-policy.js";
import { createWorkspaceNetwork, hideGrantUrls } from "./workspace-network.js";

const secretsRoot = await mkdtemp(join(tmpdir(), "sandpilot-network-"));
after(() => rm(secretsRoot, { force: true, recursive: true }));

const createNetwork = (allowedHosts: string, labels: Record<string, string> = {}) => {
  const accept = new Map<string, (connection: Duplex) => void>();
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
        return [{ Id: "running", Labels: labels }];
      }
    } as unknown as Docker,
    log: { info: () => undefined, warn: () => undefined },
    async openTunnel(containerId, onConnection) {
      accept.set(containerId, onConnection);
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
    secretsRoot
  });

  /** Asks for a connection as a program in the container does. */
  const connect = async (containerId: string, host: string) => {
    const [program, connection] = duplexPair();
    accept.get(containerId)?.(connection);
    program.write(`CONNECT ${host}:22 HTTP/1.1\r\nHost: ${host}\r\n\r\n`);
    return String(await buffer(program));
  };

  return { connect, filters, network, open };
};

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("only a list of hosts takes the network away from new containers", () => {
  assert.deepEqual(createNetwork("").network.containers.containerOptions(null), {});

  const options = createNetwork("default").network.containers.containerOptions(null);
  assert.equal(options.HostConfig?.NetworkMode, "none");
  assert.equal(options.Labels?.["sandpilot.network"], "limited");
  assert.ok(options.Env?.includes("HTTPS_PROXY=http://127.0.0.1:47800"));
});

test("a limited container is connected also after the limit was removed", async () => {
  const limited = createNetwork("", { "sandpilot.network": "limited" });
  await limited.network.containers.started("a");
  assert.deepEqual([...limited.open], ["a"]);
  await limited.network.containers.forget("a");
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

const limitedLabels = { "sandpilot.network": "limited" };
const ownListLabels = { ...limitedLabels, "sandpilot.network.list": "workspace" };

test("each workspace has its own list, which changes while it runs", async () => {
  const { connect, network } = createNetwork("", ownListLabels);
  const options = network.containers.containerOptions(["example.com"]);
  assert.equal(options.HostConfig?.NetworkMode, "none");
  assert.equal(options.Labels?.["sandpilot.network.list"], "workspace");

  for (const [id, host] of [["one", "example.com"], ["two", "example.org"]] as const) {
    await network.containers.created(id, [host]);
    await network.containers.started(id);
  }

  // Port 22 is refused for every host, so an allowed one gets another answer.
  assert.match(await connect("one", "example.com"), /blocked port 22/);
  assert.match(await connect("one", "example.org"), /blocked example\.org/);
  assert.match(await connect("two", "example.org"), /blocked port 22/);
  assert.deepEqual(await network.inspect("one"), {
    allowedHosts: ["example.com"],
    blockedHosts: ["example.org"],
    isLimited: true
  });

  assert.deepEqual(await network.change("one", ["example.com", "Example.org"]), {
    allowedHosts: ["example.com", "example.org"],
    blockedHosts: [],
    isLimited: true
  });
  assert.match(await connect("one", "example.org"), /blocked port 22/);
  assert.equal("error" in (await network.change("one", ["https://a.test"])), true);

  // A restarted runner reads the lists again.
  const restarted = createNetwork("", ownListLabels);
  assert.deepEqual((await restarted.network.inspect("one")) as object, {
    allowedHosts: ["example.com", "example.org"],
    blockedHosts: [],
    isLimited: true
  });

  await network.containers.forget("one");
  await network.containers.forget("two");
  assert.deepEqual(await readdir(join(secretsRoot, "workspace-networks")), []);
});

test("a lost or damaged list closes the network instead of opening it", async () => {
  const lost = createNetwork("", ownListLabels);
  await lost.network.containers.started("lost");
  assert.match(await lost.connect("lost", "github.com"), /blocked github\.com/);

  const damaged = createNetwork("default", limitedLabels);
  await damaged.network.change("damaged", ["example.com"]);
  const file = join(secretsRoot, "workspace-networks", "damaged.json");
  assert.equal(await readFile(file, "utf8"), '["example.com"]');
  await writeFile(file, "[");

  const restarted = createNetwork("default", limitedLabels);
  await restarted.network.containers.started("damaged");
  assert.match(await restarted.connect("damaged", "github.com"), /blocked github\.com/);
  await restarted.network.containers.forget("damaged");
});

test("workspaces without a list follow the operator, and others cannot be limited", async () => {
  const operator = createNetwork("default", limitedLabels);
  await operator.network.containers.started("a");
  assert.match(await operator.connect("a", "github.com"), /blocked port 22/);
  assert.deepEqual(await operator.network.inspect("a"), {
    allowedHosts: ["default"],
    blockedHosts: [],
    isLimited: true
  });

  const open = createNetwork("default");
  assert.deepEqual(await open.network.inspect("a"), {
    allowedHosts: null,
    blockedHosts: [],
    isLimited: false
  });
  const changed = await open.network.change("a", ["example.com"]);
  assert.equal("error" in changed && changed.error.code, "WORKSPACE_NOT_LIMITED");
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
