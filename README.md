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

| Command           | Does                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `pnpm dev`        | Builds `shared`, then runs every package in watch mode                                     |
| `pnpm build`      | Production builds of all packages                                                          |
| `pnpm check`      | Typecheck, lint and format check                                                           |
| `pnpm test`       | Unit and integration tests (Vitest)                                                        |
| `pnpm e2e`        | Builds and runs the apps on ports 3100/8797, then Playwright                               |
| `pnpm test:live`  | Opt-in: one real council round against OpenRouter (spends tokens)                          |
| `pnpm db:up`      | Starts Postgres and waits until it is healthy                                              |
| `pnpm db:down`    | Stops Postgres (data persists in the `aether-pgdata` volume)                               |
| `pnpm db:migrate` | Applies pending migrations (the server also does this on boot unless `AUTO_MIGRATE=false`) |

Run `pnpm --filter @aether/e2e exec playwright install chromium` once before the first `pnpm e2e`.
Server integration tests and E2E use the `aether_test` database (`DATABASE_URL_TEST`), so `pnpm db:up` must be running.

## LLM providers

The app runs on the deterministic **mock** engine by default. To use a live model, set `LLM_PROVIDER` and the provider's variables in `.env` (see `.env.example`). The server checks them at boot and lists anything missing.

| Provider               | Required                                                                     | Notes                                                                                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openrouter` (primary) | `OPENROUTER_API_KEY`, `COUNCIL_MODEL`, `SUBAGENT_MODEL`                      | Requests set `provider.require_parameters`, so OpenRouter only routes to models that honour the JSON schema.                                                   |
| `openai`               | `COUNCIL_MODEL`, `SUBAGENT_MODEL`, and `OPENAI_API_KEY` or `OPENAI_BASE_URL` | Also any OpenAI-compatible server (Ollama, LM Studio, vLLM) via `OPENAI_BASE_URL`.                                                                             |
| `anthropic`            | nothing (defaults to `claude-opus-5-5` and `claude-haiku-5-5`)               | Credentials: `ANTHROPIC_API_KEY`, or the SDK's own resolution such as `ant auth login`. Server-side refusal fallbacks are enabled on models that support them. |
| `gemini`               | `GEMINI_API_KEY`, `COUNCIL_MODEL`, `SUBAGENT_MODEL`                          |                                                                                                                                                                |

- **Two tiers.** Council agents use `COUNCIL_MODEL`; sub-agents and the hand-raise review use the cheaper `SUBAGENT_MODEL`.
- **Scope is enforced after the model answers.** A reply that breaks scope rules gets one retry with the violations listed; anything still out of scope is dropped (or turned into a deferral) and recorded in the scope audit. A reply that is not valid JSON gets one retry with the parse error.
- **Cost control.** `SESSION_TOKEN_BUDGET` caps fresh tokens per session; once spent, further turns are skipped with a visible error. Pausing a session stops new model calls.
- **Reproducibility.** Every response is cached in Postgres by a hash of the full request. `LLM_REPLAY=1` serves only cached responses, so a session can be re-run exactly without calling the provider.
- **Live smoke test.** `pnpm test:live` runs one full council round against OpenRouter using `OPENROUTER_API_KEY`, `COUNCIL_MODEL` and `SUBAGENT_MODEL` from the environment or `.env`. It spends real tokens and is skipped by `pnpm test`.

## HTTP API

All routes are under `/api`. Errors always have the shape `{ "error": "<CODE>", "message": "…", "issues"?: [{ "path", "message" }] }`.

| Method & path                                    | Purpose                                                                                | Success              | Notable errors                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------ |
| `GET /health`                                    | Service and database status                                                            | 200 / 503            |                                                              |
| `GET /councils`                                  | Council summaries, presets first                                                       | 200                  |                                                              |
| `GET /councils/:id`                              | Full council config                                                                    | 200                  | 404 `COUNCIL_NOT_FOUND`                                      |
| `POST /councils`                                 | Create a user council                                                                  | 201                  | 422 `VALIDATION_FAILED` (field issues), 409 `COUNCIL_EXISTS` |
| `PUT /councils/:id`                              | Replace a user council                                                                 | 200                  | 403 `PRESET_READ_ONLY`, 422 id change                        |
| `DELETE /councils/:id`                           | Delete a user council                                                                  | 204                  | 403 `PRESET_READ_ONLY`                                       |
| `POST /councils/validate`                        | Dry-run validation for the editor                                                      | 200 `{ ok, issues }` |                                                              |
| `POST /sessions`                                 | Start a session `{ councilId, mode, prompt, seed?, pacing? }`                          | 201                  | 404 `COUNCIL_NOT_FOUND`, 422                                 |
| `GET /sessions`                                  | Recent sessions                                                                        | 200                  |                                                              |
| `GET /sessions/:id`                              | Metadata, status and the reduced session view                                          | 200                  | 404 `SESSION_NOT_FOUND`                                      |
| `GET /sessions/:id/stream`                       | Server-Sent Events; resumes after `Last-Event-ID` or `?after=`; ends with `event: end` | 200                  | 404, 422                                                     |
| `POST /sessions/:id/spotlight`                   | `{ agentId \| null }`                                                                  | 204                  | 409 `INVALID_STATE`, 422 `UNKNOWN_AGENT`                     |
| `POST /sessions/:id/messages`                    | `{ text }`; agents reply on the stream                                                 | 202                  | 409, 422 `EMPTY_MESSAGE`                                     |
| `POST /sessions/:id/invite`                      | `{ agentId }` with a raised hand                                                       | 202                  | 409 `NO_PENDING_PING`                                        |
| `POST /sessions/:id/dismiss`                     | `{ agentId }`                                                                          | 204                  | 409 `NO_PENDING_PING`                                        |
| `POST /sessions/:id/pacing`                      | `{ speed?, paused?, step? }`                                                           | 204                  | 422                                                          |
| `POST /sessions/:id/close`                       | End the session                                                                        | 204                  |                                                              |
| `GET /sessions/:id/export?format=json\|md\|html` | Download the session                                                                   | 200                  | 404, 422                                                     |

Commands on a session that has ended (closed, idle-timed-out, or interrupted by a server restart) return 409 `SESSION_NOT_LIVE`; it can still be streamed and exported.
