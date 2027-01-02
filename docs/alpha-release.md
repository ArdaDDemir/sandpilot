# Release checklist

1. Move the unreleased notes in `CHANGELOG.md` under the new version and date, and
   set the same version in the root `package.json`.
2. Run the checks:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm audit
```

3. Run the end-to-end check against a rebuilt image:

```bash
pnpm workspace:image:build
pnpm start
pnpm smoke:workspace   # in a second shell
```

4. Check what CI cannot: a Codex login and session, and a clone and push to a
   private GitHub repository.
5. Update the screenshots in `docs/assets/screenshots` if the dashboard changed. Use
   sample data only.
6. Confirm that CI passes on `main`.
7. Tag the commit and publish a GitHub pre-release with the changelog section as its
   notes:

```bash
git tag v0.1.0-alpha.12
git push origin v0.1.0-alpha.12
```

8. Delete the smoke-test workspaces.
