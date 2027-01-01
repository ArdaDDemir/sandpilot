# Keys and workspace network

Workspaces run code that nobody has checked: what an agent writes, and what a package
manager installs. Sandpilot keeps your API keys and your GitHub token away from that code,
and can limit which hosts it reaches.

## Keys stay outside

API keys for Codex, Claude Code and OpenCode, and the GitHub token, never enter the
container:

1. The runner opens a tunnel into the container. It ends at `127.0.0.1:47800` there.
2. The agent or Git gets an address on that port with a random code in it, and no key.
3. The runner receives the request, adds the key and sends it to the provider.

The address works only from that container. For an agent it ends with the session, and it
passes on requests to the API of the connected provider only. For Git it ends with the
command, and it reaches only the repository that is being cloned or pushed.

Code in the workspace can still **use** the address while it exists, so it can spend money
on your key during a session. It cannot copy the key. Use a key with a spending limit.

This does not cover:

- **A ChatGPT login for Codex.** Codex needs the file itself, so a session that uses one gets
  a copy. Code in the workspace can read it, also after the session ends. An OpenAI API key
  does not have this problem.
- A login or a key that you enter inside the workspace, such as a Claude subscription.

There is nothing to set up, and existing workspaces get it too. A custom workspace image
needs Node.js, and port 47800 must be free in the workspace.

## Limit the network

By default a workspace reaches every address that Docker containers reach, which can include
the host and your private network. To allow only some hosts, set this in `.env` and restart
Sandpilot:

```bash
SANDPILOT_WORKSPACE_ALLOWED_HOSTS="default, example.com, *.example.org"
```

- `default` stands for the sign-in and API hosts of Claude Code, Codex and OpenCode,
  GitHub, npm, Yarn, PyPI and nodejs.org.
- `*.example.org` allows every name below `example.org`, but not `example.org` itself.
- Entries have no scheme, port or path. Sandpilot does not start with an invalid list.

Workspaces that you create afterwards have no network interface at all. Programs in them
reach the allowed hosts through a proxy in the runner, which `HTTP_PROXY` and `HTTPS_PROXY`
point to. Code that ignores the proxy reaches nothing. Terminals, files, Git in the
dashboard, previews and agents work as usual.

Existing workspaces keep their network. Create new ones to limit them. Changes to the list
apply to all limited workspaces after a restart. To go back, empty the setting and restart:
limited workspaces then reach every public host, still through the proxy.

### When something is blocked

The error names the host, for example `CONNECT tunnel failed, response 403`. **Diagnostics**
lists the hosts that were blocked since the runner started.

These do not work in a limited workspace:

- Git over SSH. Use HTTPS remotes.
- Ports other than 80 and 443, and anything that is not HTTP or TLS, such as a database on
  another server.
- Names that lead to private addresses, also when they are on the list.
- Programs that do not support proxies.

### What the limit does not stop

An allowed host can receive data. Code can send what it finds in the workspace to a GitHub
repository or a package registry of an attacker, because those hosts are on the list. Keep
the list short if the workspace contains something confidential.
