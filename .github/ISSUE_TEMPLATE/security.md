---
name: Security report
about: Read this before reporting a security issue
title: "security: "
labels: security
assignees: ""
---

## Please do not post sensitive details publicly

Sandpilot is early alpha and may handle provider auth files, workspace data, cookies, and database credentials.

Do not include:

- Provider tokens
- `auth.json` contents
- Private keys
- Session cookies
- Database URLs with credentials
- Exploit details against a live system you do not own

## Contact

Before broad public release, this repository should add a private security contact or GitHub Security Advisory workflow.

If no private contact is listed, open a minimal issue that says you have a security concern and ask for a private reporting path. Do not include exploit details in the public issue.

## Affected area

- [ ] Authentication/session
- [ ] Provider auth/secrets
- [ ] Runner/Docker
- [ ] Workspace file access
- [ ] Terminal/exec
- [ ] Preview ports
- [ ] Other
