# Changelog

## 0.1.0-alpha.12 - 2027-01-02

### Upgrading

- Back up the database. Then run `pnpm install`, `pnpm db:migrate:deploy`, `pnpm build` and
  the command that you built the workspace image with, `pnpm workspace:image:build` or
  `pnpm workspace:image:build:agents`.
- The migration adds one table. alpha.11 also runs with the newer database, see [Undo the
  logout migration](docs/operations.md#undo-the-logout-migration).
- Open previews ask for the login once more. Select them in the dashboard to go on.
- To see the checks of pull requests, the GitHub token also needs `Actions: read` and
  `Commit statuses: read`. See [GitHub](docs/provider-auth.md#github).
- Node.js 22 has to be 22.13 or newer. Node.js 24 and newer work as before.
- If your `DATABASE_URL` contains `sslmode=require`, the certificate of the database is now
  checked. Use `sslmode=no-verify` to keep it as it was. Limits such as `connection_limit`
  in the URL no longer have an effect.

### Added

- The Git tab follows the [pull request of the
  branch](docs/workspaces.md#follow-a-pull-request): its state, its checks and the open
  comments. Send failed checks, with the end of their log, and comments to the agent.
- The Preview tab lists the servers that run in the workspace. Select one to open it, without
  entering a port.
- Choose the hosts that a workspace reaches [when you create
  it](docs/workspace-network.md#limit-one-workspace), and change them while it runs in the new
  Network tab. It also lists what was blocked.

### Changed

- Logging out also closes the terminals and previews of that login, and a copy of its cookie no
  longer works. Before, previews stayed open for up to 12 hours. Other devices stay signed in.
- New workspaces have Node.js 26. Existing ones keep the version that they were created with.
- Prisma 7 instead of Prisma 6, which no longer gets security fixes.
- TypeScript 6, ESLint 10 and newer GitHub Actions.

### Fixed

- A limited workspace could reach IPv6 addresses of the host and of private networks when
  `SANDPILOT_WORKSPACE_ALLOWED_HOSTS` was emptied after its creation. Workspaces with a list
  were not affected.
- Previews on `http://localhost` asked for the login again and again in Safari.

## 0.1.0-alpha.11 - 2027-01-02

### Upgrading

- Back up the database, then run `pnpm install`, `pnpm db:migrate:deploy` and `pnpm build`.
- The migration adds two columns that can be empty. alpha.10 also runs with the newer
  database, see [Undo the session migration](docs/operations.md#undo-the-session-migration).
- **Codex now runs commands and changes files without asking first.** Its own sandbox cannot
  start in a workspace, so the container is its only boundary. See
  [Security](docs/security.md#codex-without-its-own-sandbox).
- Agents end when Sandpilot stops or restarts. Select **Resume** to continue.
- To choose issues of a private repository, the GitHub token also needs `Issues: read`.

### Added

- Several agents at once in a workspace, each on its own branch in its own folder. See
  [Agent sessions](docs/workspaces.md#agent-sessions).
- A chat for every session, with the messages, steps and changes of the agent. The terminal
  is still there as a second view.
- Questions of an agent have a button for each answer.
- Start a session from a GitHub issue. The pull request gets its title and closes it.
- Choose the folder of an agent in the Git and Files tabs.
- Files that new folders need, such as `.env`, can be listed in `.worktreeinclude`.

### Changed

- Sessions have names, and the list shows which one works, waits or has a question.
- Notifications say when an agent has a question, name the branch and open the session.

### Fixed

- Codex could not run any command in a workspace without an error.
- Agents went on in the workspace after Sandpilot stopped. **Resume** then opened the same
  conversation twice.
- Output with certain control characters could freeze the terminal in the browser.
- Prompts that ended with a file name, such as `@README.md`, were not sent.

## 0.1.0-alpha.10 - 2027-01-01

### Upgrading

- Run `pnpm install` and `pnpm build`. There are no database or configuration changes.

### Added

- A demo video, in the README and on the new [site](https://ardaddemir.github.io/sandpilot/).
  The source of the site is in `site/`, see [CONTRIBUTING.md](CONTRIBUTING.md#the-site).

### Changed

- A shaded relief map on top of every page, on the login page and where a list is still empty.
- The Git tab shows all changes when it opens, below the name of each file instead of the
  header lines of Git. Diffs of more than 2,000 lines open in parts.
- The Activity tab is a timeline, grouped by day.
- The code editor has the colours of the dashboard in dark mode.

### Fixed

- On phones, the tab that is open could be outside the screen.
- After a commit, the Git tab could say that there is no diff output instead of no changes.
- An open comment stayed on the same line number when you chose another file in the Git tab.

## 0.1.0-alpha.9 - 2027-01-01

### Upgrading

- Back up the database, then run `pnpm install`, `pnpm db:migrate:deploy` and `pnpm build`.
- The migration lets a user have several accounts for a provider. It keeps connected accounts
  and deletes the rows of disconnected ones, which hold no credential.
- To go back to alpha.8, see [Undo the accounts migration](docs/operations.md#undo-the-accounts-migration).
- **Providers** is now called **Accounts**. Scripts that use the `/providers` API need the
  new routes.

### Added

- Several accounts for Codex, Claude Code and OpenCode. Choose one when you start or resume a
  session; the conversation is kept when you change it. See
  [Accounts](docs/provider-auth.md).
- Codex with an OpenAI API key, which stays outside the workspace.
- Claude subscriptions as named accounts. You still sign in inside the workspace.
- Ctrl+Enter or Cmd+Enter sends the prompt to the agent.

### Changed

- New look for the whole dashboard, in light and dark mode and on phones.
- New workspaces no longer have the Codex login mounted. Only sessions that use a ChatGPT
  login get a copy.
- Workspaces created before you connected Codex can use it as well.

## 0.1.0-alpha.8 - 2027-01-01

### Upgrading

- Run `pnpm install` and `pnpm build`. There are no database changes.
- A custom workspace image needs Node.js, and port 47800 must be free in the workspace.
- To limit the network of new workspaces, set `SANDPILOT_WORKSPACE_ALLOWED_HOSTS`. It is
  off by default.

### Added

- API keys for Claude Code and OpenCode and the GitHub token no longer enter the workspace.
  The runner adds them to the requests. Codex still needs its login in the workspace. See
  [Keys and workspace network](docs/workspace-network.md).
- A list of hosts that new workspaces can reach. They have no other network access.

### Changed

- The GitHub token gives a clone or push access to that one repository only.
- Claude Code no longer asks whether to use the API key.

## 0.1.0-alpha.7 - 2027-01-01

### Upgrading

- Run `pnpm install`, `pnpm db:migrate:deploy` and `pnpm build`.
- The migration adds the table `PushSubscription` and changes nothing else. Version
  alpha.6 runs with it, so going back needs no database change. To remove it as well, drop
  the table and delete its row from `_prisma_migrations`.
- To open pull requests, the GitHub token needs `Pull requests: write`. Cloning and pushing
  work as before without it.

### Added

- Notifications when an agent finishes, needs an answer or stops, also with the dashboard
  closed. See [Notifications and phone use](docs/notifications.md).
- The dashboard can be installed on phones and computers. Touch screens get the terminal
  keys that agents ask for.
- Create and switch branches, and open a pull request on GitHub, in the Git tab.
- Comments on lines of a diff, which become one prompt for the agent.
- The Git tab shows the content of new files before they are staged.

### Changed

- Prompts with several lines reach the agent as one prompt.
- On phones, the Git and Agent tabs show the diff and the terminal before the forms.

### Fixed

- An agent session that ends while no browser is open is marked as stopped.

## 0.1.0-alpha.6 - 2027-01-01

### Upgrading

- Run `pnpm install` and `pnpm build`. There are no database changes.
- To use Claude Code or OpenCode, run `pnpm workspace:image:build:agents` and create new
  workspaces.
- On `localhost`, previews move from `/previews/<id>/` to `http://<id>.localhost:4000/`.
  Old links redirect. Set `PREVIEW_BASE_DOMAIN=off` to keep the path.
- If you set `PREVIEW_BASE_DOMAIN` for your own proxy, the API now serves those hostnames.
  See [Preview domains](docs/preview.md#preview-domains).

### Added

- Claude Code and OpenCode sessions: start, prompt, resume and stop, as with Codex.
- API keys for Claude Code and OpenCode, checked with the provider and stored encrypted.
- Previews have their own hostname, with WebSockets, live reload, all HTTP methods and
  streaming.

### Fixed

- Previews reach dev servers that listen only on the IPv6 loopback address, as Vite does by
  default.

## 0.1.0-alpha.5 - 2027-01-01

### Upgrading

- Run `pnpm install`, `docker compose -f infra/docker-compose.yml up -d --wait
  --remove-orphans`, `pnpm db:migrate:deploy`, `pnpm workspace:image:build`, and
  `pnpm build`.
- Node.js 22 or newer is required. Corepack is no longer used.
- Redis was only health-checked and is gone. Remove `REDIS_URL` from `.env`. The old
  Redis volume stays on disk until you delete it.
- `API_HOST` now defaults to `127.0.0.1`. Set it explicitly if clients connect to the
  API from other machines without a reverse proxy.
- Sandpilot no longer starts with the example `AUTH_SECRET`, including in development.
  A new value logs everyone out, and GitHub has to be connected again.
- Set `COOKIE_DOMAIN` if the dashboard and the API use different hostnames.
- Existing workspaces keep their old image and limits. Create new ones to get the
  new image.

### Security

- The runner requires a bearer token. Before, any process that could reach its port,
  including code in a workspace, could control Docker through it.
- The API rejects WebSocket connections and state-changing requests from other
  origins. Before, a website could open a workspace terminal through a logged-in
  browser.
- Preview pages can no longer call the API or replace the session cookie.
- Postgres is published on `127.0.0.1` only. It was reachable on all interfaces with a
  known password.
- The file browser no longer follows links that lead outside `/workspace`.
- Workspace containers run with `no-new-privileges`, a process limit, and optional
  memory and CPU limits.
- Updated all dependencies with known vulnerabilities, including Next.js.

### Added

- Production mode: `pnpm build` and `pnpm start`.
- `pnpm test` runs every test suite. CI also runs the workspace smoke test against
  real containers.
- Pushing to GitHub over HTTPS uses the connected token.
- The dashboard shows measured service health and the remaining setup steps.
- Dark mode, error and not-found pages, and links to individual workspace tabs.
- `less`, `nano`, and UTF-8 locale in the workspace image.

### Changed

- New dashboard design.
- Updated the bundled Codex CLI to 0.180.0 and the workspace image to Node.js 24.
- `WEB_HOST` and `WEB_PORT` configure the dashboard address.

### Fixed

- Logging in did not work when the dashboard and the API had different hostnames.
- The Codex device code never reached the browser.
- Resuming a Codex session deleted its conversation first.
- Reconnecting to an agent session stored its output again, sometimes out of order.
- Agent output that only mentioned words such as "secret" was hidden.
- Edits typed while a file was saving were marked as saved, and switching tabs
  discarded unsaved edits without a warning.
- Closed terminals left their shell running in the workspace.
- Unstaging a renamed file left half of the rename staged.
- Previews lost all but one cookie and decoded escaped characters in paths.
- Creating a workspace got stuck when the stored GitHub token was unreadable.
- A malformed terminal message, or a resize at the wrong moment, stopped the runner
  and with it all of Sandpilot.
- Files larger than about 128 KB could not be saved.
- A broken symbolic link made its whole directory unreadable.
- Paths with non-ASCII characters were garbled in Git status, and some characters
  were garbled in the terminal.
- The initial terminal size was lost, and its last line was cut off.
- The dashboard showed "healthy" and "connected" without checking anything.
- Diagnostics warned about the default setup.

## 0.1.0-alpha.4 - 2026-05-03

Sandpilot `0.1.0-alpha.4` adds the stable dogfood loop, safer alpha operation
defaults, and a first workspace audit trail.

### Added

- Core dogfood loop panel on workspace detail pages for the run, edit, review,
  preview, and cleanup flow.
- Backend audit events for provider, workspace, file, Git, and preview actions.
- Workspace Activity tab for recent audit events with safe metadata rendering.
- Release documentation for the `v0.1.0-alpha.4` pre-release.

### Security

- Runner defaults and docs now emphasize keeping the runner private by default.
- Audit event metadata intentionally avoids token contents, file contents,
  diffs, terminal output, auth headers, and commit-message contents.

### Known Limitations

- Docker-backed workspace smoke testing still requires a host with Docker
  running and the workspace image available.
- The audit trail is workspace-scoped; organization-wide feeds, retention,
  export, and approval workflows remain future work.

## 0.1.0-alpha.3 - 2026-05-03

Sandpilot `0.1.0-alpha.3` fixes the GitHub Actions CI setup for pnpm/Corepack and supersedes `0.1.0-alpha.2`.

### Fixed

- Enabled pnpm before configuring the GitHub Actions pnpm cache so CI can install dependencies on clean runners.
- Declared the shared package's URL type environment explicitly for clean Linux typechecks.
- Added the runner's Docker client type dependency explicitly for clean installs.

## 0.1.0-alpha.2 - 2026-05-03

Sandpilot `0.1.0-alpha.2` was the first broad public alpha target for local development and self-hosted dogfooding.

### Added

- Next.js web dashboard for authenticated Sandpilot users.
- Fastify API with local email/password auth and HTTP-only cookie sessions.
- First-user setup flow with registration closed after the initial account exists.
- Runner service for host-side Docker, workspace, provider auth, and exec operations.
- Docker-backed workspace lifecycle management.
- Browser terminal, file browser, CodeMirror text editing, Git status/diff/stage/commit/push, and preview port tooling.
- Provider settings for Codex, Claude Code, OpenCode, and GitHub, with Codex and GitHub connection flows.
- Local diagnostics, preflight checks, and smoke-test scripts.
- Refreshed alpha UI with desktop sidebar navigation, mobile hamburger navigation, dashboard status panels, and release screenshots.

### Security

- Provider auth material is handled by the runner and is not sent back to the browser.
- Workspace containers do not receive the host Docker socket.
- Alpha instances should not be exposed directly to the public internet without TLS, firewalling, strong auth, and operator review.

### Known Limitations

- This is an alpha release with breaking changes expected.
- OAuth, SSH key management, multi-user administration, production packaging, and hardened deployment automation are still future work.
- Workspace containers provide useful isolation but are not a complete security boundary.

See [Known limitations](docs/known-limitations.md) and [Security](docs/security.md) before running Sandpilot beyond local development.
