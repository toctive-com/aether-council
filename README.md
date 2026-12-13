# AetherCouncil

A 3D council hall where a council of strictly scoped AI agents, each with a private sub-agent squad, deliberates on your problems, debates and goals.

## Documentation

| Doc                                              | For                                                                                     |
| ------------------------------------------------ | --------------------------------------------------------------------------------------- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)     | How the packages fit together, data flow, server modules, web routes, testing strategy  |
| [docs/EVENT_PROTOCOL.md](docs/EVENT_PROTOCOL.md) | Every session event, SSE transport, reducer guarantees, archive format, adding an event |
| [docs/COUNCIL_CONFIG.md](docs/COUNCIL_CONFIG.md) | Writing a council: every field and validation rule, with a complete worked example      |
| [docs/ASSISTANT.md](docs/ASSISTANT.md)           | The platform assistant: panel and page, proposals and confirmation, demo commands, API  |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)         | Production images, the Compose stack, environment and the Coolify deployment            |
| [docs/PLAN.md](docs/PLAN.md)                     | The original design and phased delivery plan, with notes on what each phase shipped     |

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

| Command                                                    | Does                                                                                                                             |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                                 | Builds `shared`, then runs every package in watch mode                                                                           |
| `pnpm build`                                               | Production builds of all packages                                                                                                |
| `pnpm check`                                               | Typecheck, lint and format check                                                                                                 |
| `pnpm test`                                                | Unit and integration tests (Vitest)                                                                                              |
| `pnpm e2e`                                                 | Builds and runs the apps on ports 3100/8797, then Playwright                                                                     |
| `pnpm test:live`                                           | Opt-in: one real council round against OpenRouter (spends tokens)                                                                |
| `pnpm db:up`                                               | Starts Postgres and waits until it is healthy                                                                                    |
| `pnpm db:down`                                             | Stops Postgres (data persists in the `aether-pgdata` volume)                                                                     |
| `pnpm db:migrate`                                          | Applies pending migrations (the server also does this on boot unless `AUTO_MIGRATE=false`)                                       |
| `pnpm --filter @aether/server user:reset-password <email>` | Sets a new password for an account and signs it out everywhere (pipe one in, or a random one is printed); run `pnpm build` first |

Run `pnpm --filter @aether/e2e exec playwright install chromium` once before the first `pnpm e2e`.
Server integration tests and E2E use the `aether_test` database (`DATABASE_URL_TEST`), so `pnpm db:up` must be running.

## Using the app

1. **Convene.** On the start page, pick a council (built-in: Strategy, Programming, Design) and a mode: **Problem Analysis**, **Open Debate** or **Goal & Execution Plan**. Write a prompt or start from one of the three samples, then press **Convene** (or Ctrl/⌘ + Enter). Tick **Start paused** to step through from the first beat.
2. **Watch the round.** In the hall, sub-agent orbs light up as each member consults its private squad, then members speak one at a time. The speaker is lit, the others listen, and a ✋ badge marks a hand raised on a member's own slice. Councils can have up to 64 members, seated in a tiered amphitheater.
3. **Control the pace.** Use 1x / 1.5x / 2x, Pause / Resume, and Step (one beat at a time while paused). Pausing also stops new model calls.
4. **Follow the transcript.** **All council** shows everyone. Select a member in the hall (click, or Tab and arrow keys) to switch to **Agent + sub-agents**: its messages, its squad's findings, deferrals to and from it, and messages addressed to it. In goal mode, **Goal plan** shows each member's lane of the plan. Every message shows its scope tags and the sub-agents it cites.
5. **Take the floor.** When the opening round ends, the floor panel appears under the hall.
   - **Address the council.** Write to everyone, or `@mention` members (`@` opens autocomplete; `@all` reaches every member). A preview line shows who will answer.
   - **1-on-1.** Pick a member from **Spotlight**, or press **Discuss 1-on-1** on its card. It answers first while the others listen. When you touch another member's lane, that member raises a hand: **Invite** it to speak or **Dismiss** it. **End 1-on-1** returns to the whole council.
   - **Goal plan.** In goal mode, the **Execution plan** shows each member's lane, dependencies across lanes and the critical path. Select a step for its acceptance criteria.
   - **Head of Council.** The panel under the hall is a private chat with the session's Head of Council, a session-level agent that is not a member (it sits at the dais: a gold crown in 3D, a crown badge in 2D, lit while it works). Ask it for a summary so far (**Summarise so far**), who disagrees, or what a member said; its replies link to the messages they rest on, and its latest summary leads the summary panel. When you ask, it puts questions to members ("ask Security about the launch date") and runs the floor (1-on-1s, raised hands, pause and resume); its questions and actions appear in the transcript. It works mid-round too, has its own token budget, and in demo mode understands fixed requests (say "help"). Rename it, give it instructions or pick its model in the editor's **Head of Council** section.
   - **Links and web search.** Signed in, put links in your prompt, a message to the council or a question to the Head: the server reads those pages before anyone answers (up to 5 per message, 20 per session; a hint under the box says so), and every member can cite them. Each page becomes a source (`src-1`, …) listed in the **Sources** panel under the hall, with chips on the claims, findings and Head replies that cite it. A council can also let its agents search the web (editor → **Web** → **Web search**: sub-agents, or sub-agents and members); searching needs a live OpenRouter model and is billed per search, so it is off by default.
6. **Councils page.** **Your councils** (signed in) and the shared **Templates**, each with its members' lanes, out-of-scope rules and who may cross-examine whom.
   - **Accounts.** **Sign in** (top right) or create an account to make councils of your own; your councils, sessions and assistant chats are private to you. Guests can convene the templates in demo mode. The account menu has **Settings** (your OpenRouter key, default models and password) and **Sign out**. Changing your password signs out your other devices; a forgotten password is reset by the server's operator (see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#accounts)).
   - **Make your own.** **New council** opens the editor; **Clone** copies a template (or one of your councils) into a new council and opens it for editing; templates are read-only. Your councils get **Edit**, and appear in the start page's council picker.
   - **Models.** The editor's **Models** section picks the council's model for members and for sub-agents, and each member and sub-agent can pick its own. Each picker searches OpenRouter's models by name or id and shows their price per million tokens and context size; **inherit** falls back as described under [Models and keys](#models-and-keys).
   - **Form or JSON.** The editor shows one council two ways: a form (members, in-scope items with signal keywords, out-of-scope rules and who they defer to, watched tags, 2–4 sub-agents each) and the raw JSON. Every governance rule is checked as you type; problems show next to the field and in a list that jumps to them. Renaming a member or a tag updates every reference to it.
   - **Import / export.** **Import JSON** loads a file into the editor for review; **Export JSON** downloads the current council. Nothing is saved until you press **Create council** / **Save changes**.

7. **Sessions, exports and replay.** **Sessions** in the top bar lists recent sessions.
   - **Open** a session to return to it.
   - **Replay** a session to watch it again in the hall: play or pause, choose a speed from 0.5x to 16x, scrub (marks show phase changes), step beat by beat, or jump to the end. A replay rebuilds the session from its stored event log, so it matches the original exactly.
   - **Download** a session as JSON (the full event log), Markdown or a self-contained HTML page. A session page has the same options under **Export** and **Replay**.
   - **Replay an archive file** opens a downloaded JSON archive in your browser, even one from another machine.

8. **3D hall and camera.** Where WebGL works, the hall is a 3D chamber. Orbit with drag, pan with right-drag or two fingers, and zoom with the wheel or a pinch. **Overview**, **Focus** (the selected member, else the speaker), **Table** and **Reset view** animate the camera; your own moves are never overridden in between. The **3D / 2D** switch in the hall's corner is remembered per browser.

9. **Assistant.** Press **Assistant** in the top bar (or Ctrl/⌘ + K) to open a side panel on any page, or **Open full page** for `/assistant`, which adds your conversation list and a live preview of the council being proposed. Ask it to create, edit or delete councils, add members and sub-agents, list OpenRouter models and pick the model for a council, member or sub-agent, start a session, find past sessions, or explain how something works. Every change arrives as a proposal card (a preview or a diff) that you **Confirm** or **Reject**; nothing changes before that, and a proposal goes **Out of date** if the council changed meanwhile. Without an LLM provider it runs in demo mode and understands a fixed list of commands. See [docs/ASSISTANT.md](docs/ASSISTANT.md).

Reloading a session page restores it from the server and resumes the live stream where it left off. Without WebGL, or if the 3D scene fails, the hall falls back to the 2D view automatically (`?view=2d` forces it). Keyboard and screen-reader users get every seat as a button in both views.

## Configuration

All settings come from environment variables, read from `.env` at the repo root (copy `.env.example`; every variable is documented there). The server validates them at boot and refuses to start with a list of what is wrong.

| Variable                                       | Default                                      | Purpose                                                                                     |
| ---------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `DATABASE_URL` / `DATABASE_URL_TEST`           | local Docker Postgres on port 5442           | App database / the database used by integration tests and E2E                               |
| `AUTO_MIGRATE`                                 | `true`                                       | Apply pending migrations on boot                                                            |
| `LLM_PROVIDER`                                 | `mock`                                       | `mock`, `openrouter`, `openai`, `anthropic` or `gemini` (see below)                         |
| `COUNCIL_MODEL` / `SUBAGENT_MODEL`             | provider-specific                            | Models for council members and for sub-agents                                               |
| `SESSION_TOKEN_BUDGET`                         | `auto`                                       | Fresh-token cap per session                                                                 |
| `HEAD_TOKEN_BUDGET`                            | `60000`                                      | Fresh-token cap for the Head of Council per session, apart from the members' budget         |
| `LLM_REPLAY`, `LLM_TEMPERATURE`                | `0`, not sent                                | Cache-only replay; sampling temperature (many current models reject one)                    |
| `LINK_READING`, `WEB_FETCH_ALLOW_PRIVATE`      | `true`, `false`                              | Read the pages behind users' links; let that reach private addresses (local testing only)   |
| `SERVER_PORT`, `SERVER_HOST`, `WEB_ORIGIN`     | `8787`, `127.0.0.1`, `http://localhost:3000` | API address and the browser origin(s) allowed by CORS and the CSRF check (comma-separated)  |
| `SIGNUP_ENABLED`                               | `true`                                       | Whether new accounts can be created                                                         |
| `TRUST_PROXY`                                  | `false`                                      | Proxy hops trusted for the client IP (`true` = 1, behind the web proxy)                     |
| `AUTH_SECRET`                                  | none                                         | At least 32 characters; encrypts users' saved OpenRouter keys. Unset = keys cannot be saved |
| `PLATFORM_KEY_FOR_USERS`                       | `false`                                      | Let signed-in users without a key use the server's `LLM_PROVIDER` (the operator pays)       |
| `MODELS_FIXTURE`                               | none                                         | A saved OpenRouter `/models` response to serve offline (tests); also skips key checks       |
| `TIMING_SCALE`                                 | `1`                                          | Multiplies every pacing delay; `0` is instant (tests use `0.05`)                            |
| `SESSION_IDLE_TIMEOUT_MINUTES`                 | `120`                                        | Idle live sessions are closed (still viewable, replayable and exportable)                   |
| `COUNCIL_CONCURRENCY` / `SUBAGENT_CONCURRENCY` | `4` / `8`                                    | Engine calls in flight per session                                                          |
| `VITE_API_URL`                                 | `http://localhost:8787`                      | API base URL, baked into the web bundle at build time (empty = same origin)                 |
| `API_INTERNAL_URL`                             | unset                                        | Web server only: API URL for server-side rendering and the `/api` proxy                     |

## Trying the three workflows

With `pnpm dev` running (mock mode is enough; it is deterministic for a given seed):

1. **Problem analysis.** On the start page choose **Problem Analysis**, press the **Architecture dilemma** sample, then **Convene**. Sub-agent orbs light up, each member speaks once from its own lane, and the round ends with a synthesis: the **Council summary** panel under the hall shows the chair's overview and each member's position, and every citation chip opens the message it restates in the transcript. Expected: every message carries scope tags from its speaker's lane only; anything outside it appears as "Outside my scope — deferring to …".
2. **Open debate.** Choose **Open Debate** and the **Pricing debate** sample. After positions, members whose lanes intersect cross-examine each other (a "vs" marker in the transcript), and each challenge gets a defense. When the floor opens, press **Discuss 1-on-1** on a member's card and ask a question that touches another lane (for example about cost): that member raises a hand, which you can **Invite** or **Dismiss**.
3. **Goal and execution plan.** Choose **Goal & Execution Plan** and the **Launch goal** sample. Members contribute steps in their own lanes, link them across lanes, and the **Execution plan** view shows lanes, dependencies and the critical path. Select a step for its acceptance criteria.

Afterwards, open **Sessions** to replay any of the three at up to 16x, or download it as JSON, Markdown or HTML. Each workflow is also covered end to end by `pnpm e2e`.

## Trying the assistant

Mock mode is enough: the assistant then runs in demo mode with a fixed set of commands (click **Demo mode · fixed commands** in the panel for the list).

1. Press **Assistant** in the top bar (or Ctrl/⌘ + K) and send `create a council called Launch Review with members Legal, Security and Marketing`. A **New council** card lists the three members with their lanes and sub-agents. Press **Confirm**, then **Open council**.
2. On the council's page, send `add a member Compliance to this council with sub-agents Regulation Scanner and Audit Checker`. The **Council change** card shows the diff and notes that the generated description is updated. Confirm it; the page refreshes with four members.
3. Send `remove Marketing from this council`, then press **Reject**: nothing changes. Send it again, change the council in the editor (**Edit council** → **Save changes**), then press **Confirm** on the card: it turns **Out of date** instead of overwriting your edit.
4. Send `list models matching haiku`, then `use model anthropic/claude-haiku-5.5 for sub-agents in this council`, and confirm the card. `use model default for this council` puts members back on the inherited model.
5. Send `start a debate with this council about whether to launch in Q3`, **Confirm**, then **Open session**.
6. Press **Open full page**: the same conversation, with your conversation list and a live preview of the latest pending proposal. Finish with `delete council Launch Review` and **Delete council**.

With a live provider you can talk to it freely ("design a council to review vendor contracts"). See [docs/ASSISTANT.md](docs/ASSISTANT.md) for the full command list, limits and API. These flows are covered end to end by `e2e/tests/assistant.spec.ts`.

## Models and keys

Each account brings its own model access:

- **Guests** run the built-in templates on the offline demo engine.
- **Signed-in users** save their own OpenRouter key under **Settings**. The key is checked with OpenRouter, stored encrypted with `AUTH_SECRET`, and never shown again (only its last four characters). Their sessions and assistant then run on that key, so they pay for their own usage. Without a key they get the demo engine, unless the operator sets `PLATFORM_KEY_FOR_USERS=true` to let them use the server's own provider settings below.
- **Model choice.** A council can name a model for its members and one for its sub-agents (`models.member`, `models.subAgent`), and any member or sub-agent can name its own (`model`). Anything left unset inherits, most specific first: sub-agent → council → the user's default models (Settings) → the server's `COUNCIL_MODEL` / `SUBAGENT_MODEL` when it runs on OpenRouter → `google/gemini-3.8-flash` / `anthropic/claude-haiku-5.5`. `GET /api/models` lists the OpenRouter models that can run a council (those with structured outputs), with prices, cached for an hour.

## LLM providers

These settings configure the server's own provider: used for every session in a local single-user setup, and for signed-in users without a key when `PLATFORM_KEY_FOR_USERS=true`. The app runs on the deterministic **mock** engine by default. To use a live model, set `LLM_PROVIDER` and the provider's variables in `.env` (see `.env.example`). The server checks them at boot and lists anything missing.

| Provider               | Required                                                                     | Notes                                                                                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openrouter` (primary) | `OPENROUTER_API_KEY`, `COUNCIL_MODEL`, `SUBAGENT_MODEL`                      | Requests set `provider.require_parameters`, so OpenRouter only routes to models that honour the JSON schema.                                                   |
| `openai`               | `COUNCIL_MODEL`, `SUBAGENT_MODEL`, and `OPENAI_API_KEY` or `OPENAI_BASE_URL` | Also any OpenAI-compatible server (Ollama, LM Studio, vLLM) via `OPENAI_BASE_URL`.                                                                             |
| `anthropic`            | nothing (defaults to `claude-opus-5-5` and `claude-haiku-5-5`)               | Credentials: `ANTHROPIC_API_KEY`, or the SDK's own resolution such as `ant auth login`. Server-side refusal fallbacks are enabled on models that support them. |
| `gemini`               | `GEMINI_API_KEY`, `COUNCIL_MODEL`, `SUBAGENT_MODEL`                          |                                                                                                                                                                |

- **Two tiers.** Council agents use `COUNCIL_MODEL`; sub-agents and the hand-raise review use the cheaper `SUBAGENT_MODEL`.
- **Scope is enforced after the model answers.** A reply that breaks scope rules gets one retry with the violations listed; anything still out of scope is dropped (or turned into a deferral) and recorded in the scope audit. A reply that is not valid JSON gets one retry with the parse error.
- **Temperature.** None is sent unless `LLM_TEMPERATURE` is set. Recent Claude models and many reasoning models reject one, and with `require_parameters` OpenRouter then answers 404 "No endpoints found that can handle the requested parameters" (the app's error message points this out). Failed model calls are logged on the server with provider, model, status and a redacted message.
- **The assistant** uses `COUNCIL_MODEL` with its own per-message limits (6 steps, 150,000 tokens); see [docs/ASSISTANT.md](docs/ASSISTANT.md#live-mode).
- **Cost control.** `SESSION_TOKEN_BUDGET` caps fresh tokens per session. The default, `auto`, scales with council size (20,000 per member plus 4,000 per sub-agent); set a number for a fixed cap. Once spent, further turns are skipped with a visible error. Pausing a session stops new model calls. The Head of Council has its own cap, `HEAD_TOKEN_BUDGET` (60,000 by default), so chatting with it never eats into the members' budget.
- **Reproducibility.** Every response is cached in Postgres by a hash of the full request. `LLM_REPLAY=1` serves only cached responses, so a session can be re-run exactly without calling the provider.
- **Live smoke test.** `pnpm test:live` runs one full council round against OpenRouter using `OPENROUTER_API_KEY`, `COUNCIL_MODEL` and `SUBAGENT_MODEL` from the environment or `.env`. It spends real tokens and is skipped by `pnpm test`.

## HTTP API

All routes are under `/api`. Errors always have the shape `{ "error": "<CODE>", "message": "…", "issues"?: [{ "path", "message" }] }`.

| Method & path                                    | Purpose                                                                                             | Success              | Notable errors                                               |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------ |
| `GET /health`                                    | Service and database status                                                                         | 200 / 503            |                                                              |
| `POST /auth/signup`, `POST /auth/login`          | `{ email, password, displayName? }`; sets the session cookie                                        | 201 / 200            | 409 `EMAIL_TAKEN`, 401 `INVALID_CREDENTIALS`, 429            |
| `POST /auth/logout`, `GET /auth/me`              | End the session; who is signed in (`user` is null for guests)                                       | 204 / 200            |                                                              |
| `POST /auth/password`                            | `{ currentPassword, newPassword }`; keeps this session, ends the account's others                   | 204                  | 401 `AUTH_REQUIRED`, 422 wrong current password, 429         |
| `GET /me/settings`, `PUT /me/settings`           | The user's key status, default models and model access; set `{ defaultModels }`                     | 200                  | 401 `AUTH_REQUIRED`, 422                                     |
| `PUT /me/openrouter-key`, `DELETE …`             | Save `{ key }` (checked with OpenRouter, stored encrypted) or remove it                             | 200                  | 422 rejected key, 502, 503 `KEY_STORAGE_UNAVAILABLE`         |
| `GET /models`                                    | OpenRouter models that can run a council, with prices                                               | 200                  | 503 `MODELS_UNAVAILABLE`                                     |
| `GET /councils`                                  | Council summaries: templates, then your own                                                         | 200                  |                                                              |
| `POST /councils/:id/clone`                       | Copy a template (or your council) into a new council you own; `{ id?, name? }`                      | 201                  | 404, 409                                                     |
| `GET /councils/:id`                              | Full council config                                                                                 | 200                  | 404 `COUNCIL_NOT_FOUND`                                      |
| `POST /councils`                                 | Create a user council                                                                               | 201                  | 422 `VALIDATION_FAILED` (field issues), 409 `COUNCIL_EXISTS` |
| `PUT /councils/:id`                              | Replace a user council                                                                              | 200                  | 403 `PRESET_READ_ONLY`, 422 id change                        |
| `DELETE /councils/:id`                           | Delete a user council                                                                               | 204                  | 403 `PRESET_READ_ONLY`                                       |
| `POST /councils/validate`                        | Dry-run validation for the editor                                                                   | 200 `{ ok, issues }` |                                                              |
| `POST /sessions`                                 | Start a session `{ councilId, mode, prompt, seed?, pacing? }`                                       | 201                  | 404 `COUNCIL_NOT_FOUND`, 422                                 |
| `GET /sessions`                                  | Your recent sessions                                                                                | 200                  |                                                              |
| `GET /sessions/:id`                              | Metadata, status and the reduced session view                                                       | 200                  | 404 `SESSION_NOT_FOUND`                                      |
| `GET /sessions/:id/stream`                       | Server-Sent Events; resumes after `Last-Event-ID` or `?after=`; ends with `event: end`              | 200                  | 404, 422                                                     |
| `POST /sessions/:id/spotlight`                   | `{ agentId \| null }`                                                                               | 204                  | 409 `INVALID_STATE`, 422 `UNKNOWN_AGENT`                     |
| `POST /sessions/:id/messages`                    | `{ text }`; agents reply on the stream between `session:exchange` `started` and `settled`           | 202                  | 409, 422 `EMPTY_MESSAGE`                                     |
| `POST /sessions/:id/head`                        | `{ text }`: ask the Head of Council in the private chat; its reply and actions arrive on the stream | 202                  | 409 `HEAD_BUSY` (still answering), 422 `EMPTY_MESSAGE`       |
| `POST /sessions/:id/invite`                      | `{ agentId }` with a raised hand                                                                    | 202                  | 409 `NO_PENDING_PING`                                        |
| `POST /sessions/:id/dismiss`                     | `{ agentId }`                                                                                       | 204                  | 409 `NO_PENDING_PING`                                        |
| `POST /sessions/:id/pacing`                      | `{ speed?, paused?, step? }`                                                                        | 204                  | 422                                                          |
| `POST /sessions/:id/close`                       | End the session                                                                                     | 204                  |                                                              |
| `GET /sessions/:id/export?format=json\|md\|html` | Download the session                                                                                | 200                  | 404, 422                                                     |

Creating, changing and deleting councils needs an account (401 `AUTH_REQUIRED`). Other people's councils and sessions answer 404 everywhere. See [ARCHITECTURE.md](docs/ARCHITECTURE.md#accounts-and-access).

Commands on a session that has ended (closed, idle-timed-out, or interrupted by a server restart) return 409 `SESSION_NOT_LIVE`; it can still be streamed and exported.

The assistant's routes (`/assistant/status`, `/assistant/conversations…`, `/assistant/proposals/:id/confirm|reject`) are listed in [docs/ASSISTANT.md](docs/ASSISTANT.md#http-api).
