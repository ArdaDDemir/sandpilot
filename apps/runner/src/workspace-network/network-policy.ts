import { BlockList, isIP } from "node:net";

/** What agents, Git and the package managers of the workspace image need. */
const defaultHosts = [
  "api.anthropic.com",
  "claude.ai",
  "platform.claude.com",
  "api.openai.com",
  "auth.openai.com",
  "chatgpt.com",
  "opencode.ai",
  "models.dev",
  "github.com",
  "api.github.com",
  "codeload.github.com",
  "*.githubusercontent.com",
  "registry.npmjs.org",
  "registry.yarnpkg.com",
  "nodejs.org",
  "pypi.org",
  "files.pythonhosted.org"
];

const hostPattern =
  /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export type AllowedHosts = {
  includes(host: string): boolean;
  size: number;
};

/**
 * Reads a list such as "default, example.com, *.example.org". Returns null for an empty
 * list, which means that there is no limit.
 */
export const parseAllowedHosts = (value: string): AllowedHosts | null => {
  const entries = value
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((entry) => entry.toLowerCase())
    .flatMap((entry) => (entry === "default" ? defaultHosts : [entry]));

  if (entries.length === 0) {
    return null;
  }

  const invalid = entries.find((entry) => !hostPattern.test(entry));

  // A typo must not quietly open or close the network.
  if (invalid) {
    throw new Error(
      `SANDPILOT_WORKSPACE_ALLOWED_HOSTS contains "${invalid}". Use host names such as example.com or *.example.com, without a scheme, port or path.`
    );
  }

  const hosts = new Set(entries);
  const suffixes = entries
    .filter((entry) => entry.startsWith("*."))
    .map((entry) => entry.slice(1));

  return {
    includes: (host) => {
      const name = host.toLowerCase().replace(/\.$/, "");

      return hosts.has(name) || suffixes.some((suffix) => name.endsWith(suffix));
    },
    size: hosts.size
  };
};

const privateAddresses = new BlockList();

for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3]
] as const) {
  privateAddresses.addSubnet(network, prefix, "ipv4");
}

const publicIpv6 = new BlockList();
publicIpv6.addSubnet("2000::", 3, "ipv6");

// Both forms contain an IPv4 address, which can be a private one.
const embeddedIpv4 = new BlockList();
embeddedIpv4.addSubnet("2002::", 16, "ipv6");
embeddedIpv4.addSubnet("2001::", 32, "ipv6");

/**
 * The runner opens the connections, and it can reach the host and its private network.
 * A name that leads there is refused, even when it is on the list.
 */
export const isPublicAddress = (address: string) => {
  const family = isIP(address);

  if (family === 4) {
    return !privateAddresses.check(address, "ipv4");
  }

  return (
    family === 6 &&
    publicIpv6.check(address, "ipv6") &&
    !embeddedIpv4.check(address, "ipv6")
  );
};
