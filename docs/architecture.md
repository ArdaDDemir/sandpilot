# Architecture

Sandpilot is organized as a TypeScript monorepo with three applications and three shared packages.

## Applications

- `apps/web`: Next.js dashboard for users to inspect Sandpilot state and eventually manage workspaces, provider auth, agent sessions, diffs, preview ports, and Git actions.
- `apps/api`: Fastify API server for platform control-plane endpoints. The scaffold exposes only `GET /health`.
- `apps/runner`: Node.js runner service for workspace operations. The scaffold exposes only `GET /health`.

## Packages

- `packages/shared`: Shared TypeScript types used across apps.
- `packages/config`: Shared environment and runtime config helpers.
- `packages/db`: Prisma schema and database client package.

## Infrastructure

Local development uses Docker Compose for PostgreSQL and Redis:

- PostgreSQL stores platform data.
- Redis is reserved for coordination, queues, and short-lived runner state in later phases.

## Current Data Flow

The current scaffold has no authentication, provider sessions, workspace execution, queues, or Git workflows. The web app renders a static dashboard page. The API and runner each expose a health endpoint so local process wiring can be verified before agent logic is added.

## Future Direction

The API will become the main control plane. The runner will own Docker workspace lifecycle operations and stream terminal/session state back to the platform. Provider auth will be stored and managed by the platform without baking provider-specific assumptions into the runner.
