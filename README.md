<h1 align="center">Sandpilot</h1>

<p align="center">Self-hosted Docker workspaces for coding agents, managed from your browser.</p>

<p align="center">
  <a href="https://github.com/ArdaDDemir/sandpilot/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ArdaDDemir/sandpilot/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-1b4f91"></a>
</p>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/demo/demo-still.webp">
  <img alt="Demo: start an agent from a GitHub issue and another one beside it, answer a question in the chat, comment on the diff, open the preview and prepare the pull request" src="docs/assets/demo/demo.webp">
</picture>

<p align="center">
  <a href="site/demo.mp4?raw=true">Download the full video</a> (78 seconds, no sound). Recorded in the real app with a
  sample project and sample issues. The replies of the model are scripted.
</p>

Each Sandpilot workspace is a container with its own files, terminal and Git
checkout. Start Codex, Claude Code or OpenCode sessions in it, each on a branch of its own.
Answer their questions in a chat, review the diff, preview the running app, then commit and
open a pull request. Everything runs on a machine you control.

> [!WARNING]
> Sandpilot is alpha software for a single trusted operator. Workspaces run
> arbitrary code, and containers are not a complete security boundary. Keep it on
> localhost, a VPN or another private network. Read [Security](docs/security.md)
> first.

## What works today

| Area | Status |
| --- | --- |
| Workspaces | Create, clone, start, stop and delete Docker-backed workspaces |
| Agents | [Several at once](docs/workspaces.md#agent-sessions), each on its own branch in its own folder |
| Chat | Messages and steps of each agent, with buttons to answer its questions |
| GitHub issues | Choose an issue as the task. The pull request closes it |
| Terminal | Full shell in the browser, as a non-root user |
| Files | Browse and edit text files up to 1 MB |
| Git | Branches, diff, stage, commit, push and GitHub pull requests |
| Review | Comment on lines of a diff, and [send failed checks and comments of the pull request](docs/workspaces.md#follow-a-pull-request) to the agent |
| Notifications | Know when an agent finishes or has a question, [also on your phone](docs/notifications.md) |
| Previews | Dev servers in a workspace appear by themselves. Open them with live reload, after the same login |
| Activity | Audit events for workspace, file, Git, preview and provider actions |
| Accounts | [Several for each agent](docs/provider-auth.md), with API keys or subscriptions. Choose one for each session |
| Codex | Start, resume and stop sessions with an OpenAI API key or a ChatGPT login |
| Keys and network | API keys and the GitHub token [stay outside the workspace](docs/workspace-network.md), and you can choose which hosts each workspace reaches |
| GitHub | Personal access token for private clones, HTTPS push, issues and pull requests |
| Claude Code, OpenCode | Start, resume and stop sessions. Needs the [optional image](docs/provider-auth.md#claude-code) |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/agents-dark.webp">
  <img alt="Three agents in one workspace. Claude Code asks a question, with a button for each answer" src="docs/assets/screenshots/agents-light.webp">
</picture>

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/git-dark.webp">
    <img alt="The changes of an agent, with a comment on a line" src="docs/assets/screenshots/git-light.webp" width="68%">
  </picture>
  <img alt="The same question on a phone" src="docs/assets/screenshots/agent-mobile.webp" width="22%">
</p>

## Quick start

You need [Node.js](https://nodejs.org) 24 or newer (22.13 or newer also works), pnpm 9
(`npm install -g pnpm@9.15.0`), Git, and Docker with Compose v2.

```bash
git clone https://github.com/ArdaDDemir/sandpilot.git
cd sandpilot
pnpm install
cp .env.example .env
```

Open `.env` and set `AUTH_SECRET` to a long random value, for example the output
of `openssl rand -base64 48`. Change `SANDPILOT_SEED_PASSWORD` too if anyone else
can reach the machine. Then:

```bash
docker compose -f infra/docker-compose.yml up -d --wait
pnpm db:migrate:deploy
pnpm db:seed
pnpm workspace:image:build
pnpm build
pnpm start
```

Open <http://localhost:3000> and log in with the seed account from `.env`. The
defaults are `admin@sandpilot.local` and `sandpilot`. The dashboard shows which
services are working and what is left to set up.

On Ubuntu 22.04 or 24.04, an installer does all of this and generates the secrets:

```bash
curl -fsSLO https://raw.githubusercontent.com/ArdaDDemir/sandpilot/main/scripts/install-ubuntu.sh
less install-ubuntu.sh
bash install-ubuntu.sh --install-dir "$HOME/sandpilot"
```

See [Install on Ubuntu](docs/install-ubuntu.md) for the manual steps and for
running behind a domain.

### Connect Codex

Open **Accounts** and add an OpenAI API key or a ChatGPT login. For a login, first
install the [Codex CLI](https://github.com/openai/codex) for the user that runs
Sandpilot. An existing login on the host is imported; otherwise Sandpilot starts a
device login. Details: [Accounts](docs/provider-auth.md).

### Connect Claude Code or OpenCode

They are not in the default workspace image. Run `pnpm workspace:image:build:agents`,
create a new workspace, and add an API key under **Accounts**. For Claude Code you can also
add a subscription and sign in inside the session. Claude Code is subject to
[Anthropic's terms](docs/provider-auth.md#claude-code).

## How it fits together

```text
Browser
  └─ apps/web      Next.js dashboard                 127.0.0.1:3000
  └─ apps/api      Auth, ownership checks, previews  127.0.0.1:4000
       ├─ PostgreSQL                                 127.0.0.1:15432
       └─ apps/runner   Docker, files, Git, agents   127.0.0.1:4001
            └─ workspace containers
```

Only the runner talks to Docker. It accepts requests that carry a token shared
with the API, and the Docker socket is never mounted into a workspace. More in
[Architecture](docs/architecture.md).

## Development

```bash
pnpm dev:safe         # preflight checks, then all services with reload
pnpm typecheck
pnpm lint
pnpm test
pnpm smoke:workspace  # creates a real workspace; needs a running stack
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Documentation

- [First run](docs/first-run.md)
- [Install on Ubuntu](docs/install-ubuntu.md)
- [Workspaces](docs/workspaces.md), [accounts](docs/provider-auth.md),
  [keys and network](docs/workspace-network.md), [previews](docs/preview.md)
  and [notifications](docs/notifications.md)
- [Security](docs/security.md) and [known limitations](docs/known-limitations.md)
- [Operations: backup, restore and cleanup](docs/operations.md)
- [Roadmap](docs/roadmap.md) and [changelog](CHANGELOG.md)

## License

[AGPL-3.0-only](LICENSE). If you run a modified version as a network service, you
must offer its source to the users of that service.

Sandpilot is not affiliated with, endorsed by, or sponsored by OpenAI, Anthropic,
GitHub or any other provider. Product names are trademarks of their owners.
