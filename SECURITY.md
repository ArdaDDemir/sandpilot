# Security policy

## Reporting a vulnerability

Report vulnerabilities privately:
[open a private report](https://github.com/ArdaDDemir/sandpilot/security/advisories/new).

Include the affected version or commit, the steps to reproduce, and what an
attacker gains. Do not open a public issue, and never include real tokens,
`auth.json` contents, cookies or private keys.

## Supported versions

Sandpilot is alpha software. Only the latest release and `main` receive fixes.

## Scope

Workspace users can run any code inside their own container. That is the purpose
of the product and not a vulnerability. Reports of interest include:

- reaching the host, the runner or another user's workspace from a workspace;
- using the API or runner without valid credentials;
- a website or a preview acting as the logged-in user;
- provider credentials leaking to the browser, logs or stored events.

[docs/security.md](docs/security.md) describes the boundaries and known gaps.
