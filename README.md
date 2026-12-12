# AetherCouncil

A 3D council hall where a council of strictly scoped AI agents, each with a private sub-agent squad, deliberates on your problems, debates and goals. See [docs/PLAN.md](docs/PLAN.md) for the architecture and delivery plan.

## Workspace

| Package          | Path              | What it is                                                        |
| ---------------- | ----------------- | ----------------------------------------------------------------- |
| `@aether/shared` | `packages/shared` | Schemas, event protocol and session reducer shared by both apps   |
| `@aether/server` | `apps/server`     | Nest.js 12 on the Fastify engine; orchestration, SSE, persistence |
| `@aether/web`    | `apps/web`        | TanStack Start frontend: 3D hall and HUD                          |
| `@aether/e2e`    | `e2e`             | Playwright end-to-end tests against production builds             |

## Requirements

- Node 26+, pnpm 12+
- Docker (for Postgres 18)

## Setup

```bash
pnpm install
cp .env.example .env      # defaults run in mock mode, no API keys needed
pnpm db:up                # Postgres 18 on localhost:5442 (dev + test databases)
pnpm dev                  # web on http://localhost:3000, API on http://localhost:8787
```

## Scripts

| Command        | Does                                                         |
| -------------- | ------------------------------------------------------------ |
| `pnpm dev`     | Builds `shared`, then runs every package in watch mode       |
| `pnpm build`   | Production builds of all packages                            |
| `pnpm check`   | Typecheck, lint and format check                             |
| `pnpm test`    | Unit and integration tests (Vitest)                          |
| `pnpm e2e`     | Builds and runs the apps on ports 3100/8797, then Playwright |
| `pnpm db:up`   | Starts Postgres and waits until it is healthy                |
| `pnpm db:down` | Stops Postgres (data persists in the `aether-pgdata` volume) |

Run `pnpm --filter @aether/e2e exec playwright install chromium` once before the first `pnpm e2e`.
