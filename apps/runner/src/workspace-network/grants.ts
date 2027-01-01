import { randomBytes } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { parseGitHubRemote, type AgentModelProvider, type GitHubRepository } from "@sandpilot/shared";

/** Access to one service for one container. The gateway adds the secret. */
export type Grant = {
  allows(method: string, url: URL): boolean;
  containerId: string;
  /** Replaces every credential header of the request. */
  credentialHeaders(incoming: IncomingHttpHeaders): Record<string, string>;
  origin: string;
  /** Returns the path behind a redirect that the client may follow with this grant. */
  redirect?(location: string): string | null;
};

export type GrantStore = {
  add(grant: Grant): { path: string; revoke: () => void };
  find(token: string, containerId: string): Grant | null;
};

export const grantPathPrefix = "/grant/";

export const createGrantStore = (): GrantStore => {
  const grants = new Map<string, Grant>();

  return {
    add(grant) {
      const token = randomBytes(32).toString("base64url");
      grants.set(token, grant);

      return {
        path: `${grantPathPrefix}${token}`,
        revoke: () => {
          grants.delete(token);
        }
      };
    },
    find(token, containerId) {
      const grant = grants.get(token);

      return grant?.containerId === containerId ? grant : null;
    }
  };
};

const credentialHeaderValues: Record<string, (key: string) => string> = {
  authorization: (key) => `Bearer ${key}`,
  "x-api-key": (key) => key,
  "x-goog-api-key": (key) => key
};

export const credentialHeaderNames = [...Object.keys(credentialHeaderValues), "cookie"];

export type ModelUpstream = {
  /** Used when the client sends none of the known headers. */
  defaultHeader: string;
  origin: string;
  pathPrefix: string;
};

export const modelUpstreams: Record<AgentModelProvider, ModelUpstream> = {
  anthropic: {
    defaultHeader: "x-api-key",
    origin: "https://api.anthropic.com",
    pathPrefix: "/v1/"
  },
  google: {
    defaultHeader: "x-goog-api-key",
    origin: "https://generativelanguage.googleapis.com",
    pathPrefix: "/v1beta/"
  },
  openai: {
    defaultHeader: "authorization",
    origin: "https://api.openai.com",
    pathPrefix: "/v1/"
  },
  opencode: {
    defaultHeader: "authorization",
    origin: "https://opencode.ai",
    pathPrefix: "/zen/"
  },
  openrouter: {
    defaultHeader: "authorization",
    origin: "https://openrouter.ai",
    pathPrefix: "/api/v1/"
  }
};

export const modelGrant = ({
  apiKey,
  containerId,
  upstream
}: {
  apiKey: string;
  containerId: string;
  upstream: ModelUpstream;
}): Grant => ({
  allows: (_method, url) => url.pathname.startsWith(upstream.pathPrefix),
  containerId,
  credentialHeaders(incoming) {
    const sent = Object.keys(credentialHeaderValues).filter((name) => incoming[name]);

    return Object.fromEntries(
      (sent.length > 0 ? sent : [upstream.defaultHeader]).map((name) => [
        name,
        credentialHeaderValues[name]?.(apiKey) ?? apiKey
      ])
    );
  },
  origin: upstream.origin
});

const gitHubOrigin = "https://github.com";

const repositoryPathOf = ({ name, owner }: GitHubRepository) =>
  `/${owner}/${name}`.toLowerCase();

/** Lets Git reach a single repository, and nothing else that the token can open. */
export const gitHubGrant = ({
  authHeader,
  containerId,
  origin = gitHubOrigin,
  repository,
  write
}: {
  authHeader: string;
  containerId: string;
  origin?: string;
  repository: GitHubRepository;
  write: boolean;
}): Grant => {
  const repositories = new Set([repositoryPathOf(repository)]);
  const authorization = authHeader.replace(/^authorization:\s*/i, "");

  return {
    allows(method, url) {
      const match =
        /^(\/[^/]+\/[^/]+?)(?:\.git)?\/(info\/refs|git-upload-pack|git-receive-pack|info\/lfs\/objects\/batch|info\/lfs\/locks\/verify)$/i.exec(
          url.pathname
        );

      if (!match || !repositories.has((match[1] ?? "").toLowerCase())) {
        return false;
      }

      const service = match[2] === "info/refs" ? url.searchParams.get("service") : match[2];

      return (
        method === (match[2] === "info/refs" ? "GET" : "POST") &&
        (write || service !== "git-receive-pack")
      );
    },
    containerId,
    credentialHeaders: () => ({ authorization }),
    origin,
    redirect(location) {
      // GitHub redirects the old name of a renamed repository.
      if (!location.startsWith(`${origin}/`)) {
        return null;
      }

      const url = new URL(location);
      const renamed = parseGitHubRemote(
        `${gitHubOrigin}${url.pathname.replace(/\/info\/refs$/, "")}`
      );

      if (!renamed) {
        return null;
      }

      repositories.add(repositoryPathOf(renamed));
      return `${url.pathname}${url.search}`;
    }
  };
};
