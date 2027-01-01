# Contributing

Thanks for helping with Sandpilot. The project is early alpha, so focused changes with clear tests are much easier to review than broad rewrites.

## Development setup

Follow the [quick start](README.md#quick-start) up to the workspace image, then
run `pnpm dev:safe` instead of building. It checks ports, Postgres and Docker, then
starts every service with reload. Log in with the seed account from `.env`.

After changing `packages/db/prisma/schema.prisma`, create a migration with
`pnpm db:migrate`.

## Before opening a pull request

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

CI runs the same checks on Node.js 22, 24 and 26, plus an end-to-end run against
real Docker containers. To run that part yourself, start Sandpilot and then:

```bash
pnpm smoke:workspace
```

Add a test for each bug you fix. Use sample data, never real personal data or
credentials, in tests, screenshots and logs.

## Code style

- Keep changes small and typed.
- Prefer existing patterns over new abstractions.
- Use argv arrays for runner commands; do not interpolate shell strings with user input.
- Keep auth, ownership, and path validation close to API boundaries.
- Do not print provider tokens or secret file contents.
- Avoid introducing dependencies unless they clearly reduce risk or complexity.

## Documentation

Update docs when behavior changes. Useful places:

- `README.md` for quickstart and release-facing summary.
- `docs/architecture.md` for system shape.
- `docs/security.md` for boundary or secret-handling changes.
- `docs/workspaces.md` for workspace behavior.
- `docs/provider-auth.md` for provider auth.
- `docs/preview.md` for preview behavior.

## The site

`site/` is a static page without a build step. Open it with any file server, for example
`npx serve site`. `pnpm scripts:test` checks its links and commands.

The **Site** workflow publishes it from `main`, but only after an owner turns on GitHub Pages
with **GitHub Actions** as the source. To take it down, turn Pages off again.

The demo is a recording of the real dashboard with a sample project and a scripted model. When
you record a new one, say so next to it, and update the start times of the steps in
`site/index.html`, `site/demo.mp4`, `site/demo-poster.webp` and the two files in
`docs/assets/demo/`. `site/social.png` is also the image for **Settings > Social preview**.

The relief map in `site/` and `apps/web/public/charts/` is invented terrain from a small erosion
simulation. It contains no map data of others, and has the license of the project.

## Reporting issues

Use the GitHub issue templates and include:

- Sandpilot commit or branch.
- Host OS and Docker version.
- Relevant `.env` values with secrets removed.
- Steps to reproduce.
- Expected and actual behavior.

Do not paste provider tokens, `auth.json`, private keys, cookies, or database credentials into public issues.

Report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).
