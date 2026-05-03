# Audit Log Design

## Goal

Add a first-class audit trail for Sandpilot control-plane actions so an operator can answer:

- Who changed a workspace or provider connection?
- What high-level action happened?
- Which workspace or provider did it affect?
- When did it happen?

This is an operations and security feature, not a terminal transcript or content history feature.

## Non-Goals

- Do not store terminal output, command input, file contents, diffs, tokens, encrypted blobs, auth headers, or raw runner payloads in audit metadata.
- Do not build the final web UI in the first implementation slice.
- Do not add global admin or multi-tenant authorization semantics yet.
- Do not make audit writes block the primary action response unless the database write itself is part of the same local store operation.

## Event Shape

An audit event records structured metadata with a small stable surface:

- `id`
- `userId`
- `workspaceId` when the event belongs to a workspace
- `action`
- `subjectType`
- `subjectId` when there is a stable subject id
- `metadata`
- `createdAt`

Recommended initial actions:

- `workspace.created`
- `workspace.started`
- `workspace.stopped`
- `workspace.deleted`
- `workspace.file_saved`
- `workspace.git_staged`
- `workspace.git_unstaged`
- `workspace.git_committed`
- `workspace.git_pushed`
- `workspace.preview_exposed`
- `workspace.preview_removed`
- `provider.connect_started`
- `provider.connected`
- `provider.disconnected`

Metadata must be allowlisted per action. Examples:

- File save: `{ "path": "src/index.ts" }`
- Git stage: `{ "pathCount": 2 }`
- Git commit: `{ "messageLength": 42 }`
- Git push: `{ "remote": "origin", "branch": "main" }`
- Provider connect: `{ "provider": "GITHUB", "authMode": "API_KEY" }`
- Preview expose: `{ "internalPort": 3000 }`

## API Surface

First slice:

- `GET /workspaces/:id/audit-events`

The route must:

- Require authentication.
- Require ownership of the workspace.
- Return newest events first.
- Default to a small limit.
- Reject another user's workspace with the existing `404 Workspace not found` pattern.

A global audit feed can come later when Sandpilot has admin roles.

## Backend Integration

Add a small `AuditEventStore` interface and inject it through `createApiServer`, matching the existing store pattern.

Initial write points:

- Workspace create/start/stop/delete routes.
- Workspace file write route after a successful runner write.
- Workspace git mutating routes after a successful runner result.
- Preview port create/delete routes after persistence changes.
- Provider connect/disconnect routes after provider state changes.

Audit write failures should be logged by the API server and should not hide a successful runner operation from the user. For local database-backed store methods that already write the same database, failures should surface naturally as database failures.

## Database Model

Add `AuditEvent` to Prisma:

- `id String @id @default(cuid())`
- `userId String`
- `workspaceId String?`
- `action String`
- `subjectType String`
- `subjectId String?`
- `metadata Json?`
- `createdAt DateTime @default(now())`

Relations:

- `user User @relation(fields: [userId], references: [id], onDelete: Cascade)`
- `workspace Workspace? @relation(fields: [workspaceId], references: [id], onDelete: Cascade)`

Indexes:

- `[userId, createdAt]`
- `[workspaceId, createdAt]`
- `[action]`
- `[subjectType, subjectId]`

## Security Rules

- Metadata is allowlisted at call sites.
- No secret-bearing values are accepted in shared helper inputs.
- No file content, terminal stream data, diff body, token, auth header, encrypted blob, or runner raw response is stored.
- Workspace-scoped reads must use the same owner checks as existing workspace routes.
- Provider events should avoid storing account credentials or verification responses beyond provider name, auth mode, and final state.

## Tests

Use TDD for the implementation.

Required backend tests:

- Workspace audit list requires authentication.
- Workspace audit list is scoped to the owner.
- Workspace audit list returns newest events first.
- File write records a safe audit event after successful runner write.
- Git commit records message length, not the commit message itself.
- Provider GitHub connect records provider and auth mode, not the token.

Database and type checks:

- Prisma schema generation/typecheck must pass.
- API tests for touched routes must pass.

## Rollout

Slice 1 ships backend storage, write helpers, and the workspace read API.

Slice 2 adds a workspace activity panel in the web app.

Slice 3 can add filtering, pagination cursors, and a global operator feed when admin roles exist.
