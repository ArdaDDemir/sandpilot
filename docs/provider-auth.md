# Accounts and provider auth

Under **Accounts** you connect the accounts that your workspaces use. Each agent can have
several, with a name for each, such as `Work` and `Personal`:

| Provider | Accounts | Where the credential is stored |
| --- | --- | --- |
| Codex | ChatGPT logins | Files in the secrets directory, one directory per account |
| Codex | OpenAI API keys | Encrypted in the database |
| Claude Code | Anthropic API keys | Encrypted in the database |
| Claude Code | Claude subscriptions | Not stored. You sign in inside each workspace |
| OpenCode | API keys of a model provider | Encrypted in the database |
| GitHub | One personal access token | Encrypted in the database |

Encryption uses a key derived from `AUTH_SECRET`. After changing it, enter the keys and the
GitHub token again.

![Accounts for each agent](assets/screenshots/accounts.webp)

## Choosing an account

A new session asks for the agent and one of its accounts. A session can continue with another
account of the same agent: stop it, choose the account below the conversation and select
**Resume**. The conversation is kept.

Sandpilot never switches accounts by itself, also not when one reaches a limit. Connect only
accounts that are yours, and check the terms of the provider before you use several.

Removing an account does not delete its sessions. To resume one, choose another account.

## Codex with a ChatGPT login

When you add a ChatGPT login:

- The runner checks that `codex` is on its `PATH`. If not, it returns `CODEX_CLI_NOT_FOUND`.
- For the first login, the runner imports an existing one from the `.codex/auth.json` of the
  host user.
- Otherwise, for every further login and for **Sign in again**, it runs `codex login --device-auth` with
  `CODEX_HOME` set to the directory of that account. The dialog shows the link and the code.
- When the CLI succeeds and the login file exists, the account becomes `Connected`.

Tokens are never sent to the browser. The runner redacts output lines that look like tokens,
bearer headers, secrets, API keys or `auth.json` content.

Some accounts reject the device login with `403 Forbidden`. Then run `codex login` on the
host, remove the other ChatGPT logins and add the account again.

The logins are stored here:

```text
${SANDPILOT_SECRETS_DIR}/users/<sha256(userId)>/codex-accounts/<sha256(accountId)>
```

A login from before several accounts were possible stays in `users/<sha256(userId)>/codex`.
`SANDPILOT_SECRETS_DIR` defaults to `.sandpilot/secrets`, relative to `apps/runner`. Removing
an account deletes only its directory.

### In the workspace

Logins are not mounted. When a session starts, the runner copies the login of the chosen
account into the directory of that session, readable by the workspace user only:

```text
/home/agent/.sandpilot/codex-home/<agentSessionId>
```

Codex renews the login there. A resumed session keeps the renewed one, unless you choose
another account or sign in again. If the session continues with an API key, the login is
removed from its directory.

Each session has its own copy, and it stays in the workspace when the session stops or the
account is removed. To get rid of the copies, delete the workspaces. Sandpilot does not copy
a renewed login back, because code in the workspace could have changed the file. If Codex
then reports that the login expired in another session, select **Sign in again**.

## Codex with an API key

Sandpilot checks the key with OpenAI and adds it to the requests of Codex. The key does not
enter the workspace.

## Permissions of Codex

Codex runs commands and changes files without asking first. Its own sandbox cannot start in a
workspace, which already is a container. See [Security](security.md#codex-without-its-own-sandbox).

Do not change this with `/permissions`. Every mode except **Full Access** needs that sandbox,
so commands fail.

## Health Checks

`GET /health` on the runner includes:

- `codexCli.available`: whether `codex --version` can run.
- `secretsDir`: the normalized configured secrets directory.
- `version`: the runner package/runtime version when available.

The protected API route `GET /system/runner-health` proxies that runner health detail for logged-in users.

## Local Smoke Test

1. Install the Codex CLI.
2. Confirm `codex --version` works for the same shell/user that starts the runner.
3. Start Postgres:

```bash
docker compose -f infra/docker-compose.yml up -d --wait
```

4. Run migrations:

```bash
pnpm db:migrate:deploy
```

5. Start Sandpilot:

```bash
pnpm dev:safe
```

6. Register or log in through the web app.
7. Open **Accounts** and select **Add account** for Codex.
8. Choose the ChatGPT login. If the host user is already logged in, the account is
   `Connected` at once. Otherwise complete the device login in the dialog.
9. Start a Codex session in a workspace with that account.

## GitHub

GitHub uses a personal access token. Sandpilot verifies the token with GitHub,
stores it encrypted in the database, and never returns it to the browser. It is
used when Sandpilot clones from or pushes to `https://github.com`, opens or follows a pull
request or lists issues, and is not sent to other hosts.

Create a fine-grained token limited to the repositories you need, with `Contents`
set to read and write. Set `Pull requests` to read and write as well to open pull requests
from the Git tab, and `Issues` to read-only to [start from
issues](workspaces.md#start-from-a-github-issue) of a private repository.

To [follow pull requests](workspaces.md#follow-a-pull-request), set `Actions` and `Commit
statuses` to read-only too. Fine-grained tokens have no permission for the checks of other
apps, so those can be missing for private repositories. A classic token with the `repo` scope
reads all of them, but it has access to every repository that you can use.

Code in the workspace cannot read the token; see [Keys and workspace
network](workspace-network.md).

OAuth app/device flows and SSH key management are future work.

## Claude Code

Claude Code is not part of the default workspace image. Build the image that contains it,
then create a new workspace:

```bash
pnpm workspace:image:build:agents
```

There are two kinds of accounts:

- **Anthropic API key.** Sandpilot checks it with Anthropic and adds it to the requests of
  Claude Code.
- **Claude subscription.** Sandpilot stores only the name. You sign in inside Claude Code
  the first time you use the account in a workspace, and the login stays in that workspace,
  in `/home/agent/.claude-accounts/<accountId>`. Sandpilot does not read or copy it.
  Removing the account does not delete these logins. To delete one, use `/logout` in Claude
  Code first, or delete the workspace.

Without an account, choose **Sign in inside this workspace**. That is the login in
`/home/agent/.claude`, which earlier versions used.

All accounts of a workspace share its conversations, but each subscription account has its
own settings, such as the theme.

Sandpilot refuses Claude subscription tokens (`sk-ant-oat...`). Anthropic does not allow
other products to store them.

The first session in a workspace asks whether you trust the files in `/workspace`. Sandpilot
does not answer for you: a trusted repository can run its own hooks and tools. The answer
also counts for the folders of agents with their own branch. With a subscription, Claude Code
first asks for a theme and lets you sign in. Use the **Terminal** view for that.

Sandpilot does not set a permission mode. Claude Code can start in its own auto mode, where
it works without asking before each step. The **Terminal** view shows the mode below the
prompt; press Shift+Tab to change it.

From February 16, 2027, auto mode needs checks by Anthropic's API. Sandpilot passes on
everything that Claude Code and the API exchange for them. Enter `/status` in the
**Terminal** view and look at **Auto mode server** to see whether they are on. Without them,
Claude Code asks you before such a step or refuses it. See [Anthropic's
page](https://code.claude.com/docs/en/auto-mode-classifier-billing).

Claude Code is software by Anthropic under its own terms. If you run it as part of a
product or service for others, read Anthropic's [legal and compliance
page](https://code.claude.com/docs/en/legal-and-compliance) first.

## OpenCode

OpenCode uses the same optional image. Choose a model provider (Anthropic, OpenAI, Google,
OpenRouter or OpenCode Zen) and enter an API key for it. Sandpilot checks the key with the
provider first. Add more accounts for other providers or keys.

Sessions use only the provider you chose. They also ignore an `opencode.json` and plugins
in the repository, because those could send your prompts to another server.

## API Keys In Workspaces

Agents never receive their API key. The runner adds it to their requests, so code in the
workspace cannot read it, but can use it while a session runs. Use a key with a spending
limit. See [Keys and workspace network](workspace-network.md).
