# Architecture

This is the map of AetherCouncil for a developer who is new to the code. It describes what exists today. For event payloads see [EVENT_PROTOCOL.md](EVENT_PROTOCOL.md). For the council config schema and governance rules see [COUNCIL_CONFIG.md](COUNCIL_CONFIG.md). For setup, scripts and the HTTP route table see the [README](../README.md). [PLAN.md](PLAN.md) records the design decisions and their history.

## 1. System overview

The repo is a pnpm workspace with four packages.

| Package          | Path              | Role                                                                                              |
| ---------------- | ----------------- | ------------------------------------------------------------------------------------------------- |
| `@aether/shared` | `packages/shared` | zod schemas, the event protocol, the session reducer, governance helpers, presets, archive format |
| `@aether/server` | `apps/server`     | Nest 12 on Fastify. Orchestration, engines (mock and LLM), SSE, Postgres persistence, exports     |
| `@aether/web`    | `apps/web`        | TanStack Start frontend. 3D hall (R3F) with a 2D fallback, HUD, editor, replay                    |
| `@aether/e2e`    | `e2e`             | Playwright tests against production builds of both apps                                           |

Dependencies point one way: `server` and `web` depend on `shared`. `shared` depends only on zod. `server` and `web` never import each other; they talk over HTTP (REST commands plus one SSE stream per session). `e2e` imports neither and drives the apps through a browser.

### The `@aether/source` export condition

`packages/shared/package.json` exports each entry point three ways:

```json
".": { "@aether/source": "./src/index.ts", "types": "./dist/index.d.ts", "default": "./dist/index.js" }
```

- **Vite and Vitest** resolve the custom condition `@aether/source`, so they compile the TypeScript source directly. See `resolve.conditions` (and `ssr.resolve.conditions`) in `apps/web/vite.config.ts`, `apps/web/vitest.config.ts`, `apps/server/vitest.config.ts` and `packages/shared/vitest.config.ts`.
- **`tsc`** also resolves it, through `customConditions` in `tsconfig.base.json`, so type-checking never needs a build of `shared`.
- **Node** does not know the condition. The built server (`node dist/main.js`) falls through to `default` and loads `packages/shared/dist`. That is why `pnpm dev`, `pnpm build` and the E2E server command build `shared` first.

A second entry point, `@aether/shared/testing`, provides `createEventFactory` for building well-formed event streams in tests of all three packages.

## 2. Data flow, end to end

```
 web                                   server                                        Postgres
 ───                                   ──────                                        ────────
 PromptComposer ── POST /api/sessions ─▶ SessionsService.create
                                          │ new CouncilSession(engine from ENGINE_FACTORY)
                                          │ sessions row (status running)
                                          ▼
                                        CouncilSession.start()
                                          │ runRound: beat gate → engine.draft* → enforceScope
                                          ▼
                                        SessionEventLog.append(type, payload)
                                          │ assigns seq + ts, zod-validates, applyEvent → view
                                          ├──▶ EventPersister.enqueue ── batch ──────────▶ session_events
                                          │                                                 sessions.last_seq
                                          └──▶ subscribers (open SSE streams)
                                                 │
 session-stream.ts ◀── GET /api/sessions/:id/stream (id: <seq>, data: <event JSON>)
   │ zod-validate, batch per animation frame
   ▼
 useSessionStore.applyEvents ── applyEvent (shared reducer) ──▶ SessionView
   │                                     (seqGap? → refetch GET /sessions/:id, reconnect)
   ▼
 HallStage (Hall3D | Hall2D) · TranscriptDrawer · FloorPanel · SummaryPanel · PlanView · SourcesPanel · AgentCard

 Later: GET /api/sessions/:id/export?format=json|md|html ──▶ archive / Markdown / HTML
        ReplayWorkspace replays a JSON archive through the same reducer, in the browser
 Any page: AssistantPanel / /assistant ── POST /api/assistant/conversations/:id/messages ─▶ AssistantService
        brain (rules | LLM) runs tools; a change is a proposal ── POST /api/assistant/proposals/:id/confirm (§7)
```

Key points:

1. **The event log is the state.** Every observable change is one event in an append-only log. The same pure reducer (`applyEvent` / `reduceEvents` in `packages/shared/src/reducer/session-reducer.ts`) produces the `SessionView` on the server (orchestrator decisions, `GET /sessions/:id`, exports) and in the browser (live UI, replay).
2. **The server decides from the view the UI shows.** `SessionEventLog` (`apps/server/src/orchestrator/event-log.ts`) folds each event into its own view as it appends it. The orchestrator reads that view to check pending hand-raises, the spotlight, findings and so on.
3. **Commands are REST, output is SSE.** `POST /sessions/:id/{spotlight,messages,invite,dismiss,pacing,close}` change the session. Their visible effect always arrives as events on the stream, never in the HTTP response.
4. **Reload and reconnect are cheap.** The session page loads a snapshot (`GET /sessions/:id` returns the reduced view, including `lastSeq`), then opens the stream with `?after=<lastSeq>`. The browser's `EventSource` reconnects with `Last-Event-ID` on its own.

## 3. Server (`apps/server`)

### Bootstrap

`src/main.ts` loads the repo-root `.env` if present, validates config with `loadServerConfig` (`src/config.ts`), and calls `createApp` (`src/create-app.ts`). `createApp` builds `AppModule` on a `FastifyAdapter`, sets the `/api` prefix (`API_PREFIX` from `shared`), enables credentialed CORS for the `WEB_ORIGIN` list (including `PUT` and `DELETE` for the editor), registers the CSRF Origin check (`registerOriginCheck`: a state-changing request that sends an `Origin` must come from one of those origins, else 403 `ORIGIN_FORBIDDEN`), trusts `TRUST_PROXY` hops for the client IP, and enables shutdown hooks. Integration tests call the same `createApp`.

The build uses SWC (`nest-cli.json`, `builder: swc`) and Vitest uses `unplugin-swc`, because esbuild does not emit the decorator metadata Nest DI needs.

### Nest modules

| Module                                  | Owns                                                                                                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CoreModule` (in `src/app.module.ts`)   | Global `SERVER_CONFIG` and `CLOCK` providers (tokens in `src/common/tokens.ts`)                                                                                                                              |
| `modules/persistence/PersistenceModule` | Global. Opens the pg pool, runs migrations when `AUTO_MIGRATE` is on, re-seeds preset councils, provides `CouncilsRepository`, `SessionsRepository` and `UsersRepository`; closes the pool                   |
| `modules/auth/AuthModule`               | Global. `/auth/signup`, `/auth/login`, `/auth/logout`, `/auth/me`, `/auth/password`; the global `CurrentUserGuard` and `@RequireUser()`. See "Accounts and access" below                                     |
| `modules/engine/EngineModule`           | Global. Provides `ENGINE_FACTORY` for the configured `LLM_PROVIDER`, wired to the `llm_cache` table. Tests swap it for `EngineOverrideModule` via `AppOverrides`                                             |
| `modules/health/HealthModule`           | `GET /health`: service and database status                                                                                                                                                                   |
| `modules/councils/CouncilsModule`       | Council CRUD, `POST /councils/:id/clone` and `POST /councils/validate`. Presets are read-only templates; other councils belong to their owner. No service; the controller uses `CouncilsRepository` directly |
| `modules/sessions/SessionsModule`       | `SessionsService` (live-session registry) and `SessionsController` (create, list, detail, commands, SSE in `sse.ts`)                                                                                         |
| `modules/export/ExportModule`           | `GET /sessions/:id/export`; renderers in `modules/export/renderers/` (`json.ts`, `markdown.ts`, `html.ts`)                                                                                                   |
| `modules/assistant/AssistantModule`     | `/assistant/*`: `AssistantService` (conversations, turns, proposal decisions) over `AssistantRepository`; selects the assistant brain. See §7                                                                |

Request bodies are validated with an in-house `ZodValidationPipe` (`src/common/zod-validation.pipe.ts`). Errors leave as `{ error, message, issues? }`: `ApiError` (`src/common/api-error.ts`) for HTTP-level errors, and `SessionCommandErrorFilter` (`src/common/api-exception.filter.ts`) maps orchestrator `SessionCommandError` codes to 409 / 422.

### Accounts and access

Email + password accounts (`modules/auth/`, primitives in `src/auth/`):

- **Passwords** are hashed with scrypt from `node:crypto` (`auth/password.ts`). The hash string carries its own cost, so the cost can be raised later; a login with an older-cost hash re-hashes it.
- **Sessions** are a random 256-bit token in the HttpOnly, SameSite=Lax cookie `aether_session` (`Secure` when every web origin is https). Only its SHA-256 is stored, in `auth_sessions`. They last 30 days and renew when used in their second half. Expired rows are removed at boot.
- **`CurrentUserGuard`** runs on every request and sets `request.user` (or null). It never rejects. Handlers read the user with `@CurrentUser()`; `@RequireUser()` answers guests with 401 `AUTH_REQUIRED`.
- **Login throttling** (`auth/login-throttle.ts`, in memory): 10 failed attempts per 15 minutes per client IP and, separately, per email → 429 `TOO_MANY_ATTEMPTS` with `Retry-After`. Each attempt is counted before its password is checked and taken back when it succeeds, so a burst of parallel guesses cannot slip past the limit. Wrong current passwords on `POST /auth/password` count against the same limit, keyed by user.
- **Password changes** need the current password; they keep the calling session and delete the account's other sessions. The operator CLI `src/cli/reset-password.ts` (logic in `auth/reset-password.ts`) sets a password and deletes all of the account's sessions; there is no email reset.
- **`SIGNUP_ENABLED=false`** closes registration.

Ownership rules live in one file, `src/auth/access.ts`, used by the councils controller, `SessionsService`, exports and the assistant:

- **Councils:** presets are shared templates. Anyone can read and run them; nobody can change them. Every other council belongs to its owner and does not exist for anyone else: reads and writes answer 404, not 403, so ids do not leak. Council ids are still global. A taken id answers 409 with a free suggestion, and clone and the assistant pick a free id themselves (`CouncilsRepository.freeId`).
- **Sessions:** private to the account that started them. A guest's session has no owner: it is reachable by its unguessable link but never listed.
- **Guests** may run templates only, and always on the offline `MockCouncilEngine`, whatever `LLM_PROVIDER` says.
- **Assistant:** needs an account. Conversations and proposals belong to one user, and the tools see exactly what that user sees through the API.
- **Data from before accounts** (councils, sessions and chats with no owner) is claimed by the first account created (`UsersRepository.claimUnownedIfFirst`).

The orchestrator, engines, guardrail and persistence classes are plain TypeScript. Only the thin `modules/` layer knows about Nest, so most tests run without it.

### Session registry

`SessionsService` (`src/modules/sessions/sessions.service.ts`) holds live sessions in memory: one `CouncilSession` and one `EventPersister` each.

- **Create:** look up the council (it must be visible to the caller), build an engine for its size (the demo engine for guests), construct the `CouncilSession` with `TIMING_SCALE`-scaled timing and the concurrency limits, insert the `sessions` row, subscribe the persister, then start the round in the background.
- **Access:** every read, command, stream and export checks `canSeeSession`; someone else's session answers 404 exactly like an unknown id.
- **Commands** go to the live session. A stored session that is no longer in memory answers 409 `SESSION_NOT_LIVE`.
- **Streams and exports** read from memory when live, otherwise from `session_events`.
- **Idle close:** a sweep every 60 s closes sessions idle longer than `SESSION_IDLE_TIMEOUT_MINUTES` (never while `running` or `busy`).
- **Shutdown:** open SSE streams are ended first (`beforeApplicationShutdown`), then buffered events are flushed and still-live sessions are marked `interrupted`.
- **Boot recovery:** `onModuleInit` calls `SessionsRepository.markInterrupted()`, which marks every session stored as `running` or `awaiting_user` as `interrupted`. Those sessions stay readable (detail, stream, export, replay) but accept no commands.

### Orchestration (`src/orchestrator/`)

`CouncilSession` (`council-session.ts`) runs one session. It has two layers of state.

**Command status** (`SessionStatus`): `idle → running → awaiting_user ⇄ busy`, and any status `→ closed`. `COMMAND_RULES` is the single guard table:

| Command       | Accepted in                                | Effect                                                                        |
| ------------- | ------------------------------------------ | ----------------------------------------------------------------------------- |
| `start`       | `idle`                                     | Runs the round                                                                |
| `pacing`      | `idle`, `running`, `awaiting_user`, `busy` | Speed, pause / resume, step                                                   |
| `spotlight`   | `awaiting_user`                            | Sets or clears the 1-on-1 member; clearing expires raised hands               |
| `message`     | `awaiting_user`                            | Spotlighted member first, then `@mentions` (`@all` = everyone), else everyone |
| `invite`      | `awaiting_user`                            | A member with a raised hand speaks on its slice                               |
| `dismissPing` | `awaiting_user`, `busy`                    | Lowers a hand                                                                 |
| `close`       | any but `closed` (idempotent)              | Aborts in-flight engine calls, emits `session:completed`                      |

A command in the wrong status throws `SessionCommandError('INVALID_STATE')`. Messages and invitations set `busy` and are bracketed by `session:exchange` `started` / `settled`, which the web uses to know when the floor is open again.

**Round phases** (`runRound`): `dispatch → subagents → round → (cross_exam in debate | linking in goal) → synthesis → awaiting_user`, then `spotlight` while a 1-on-1 is active.

- **Sub-agents** run in parallel under `SUBAGENT_CONCURRENCY` (default 8). Their reports are presented through a serial queue, one beat each. A failed sub-agent is reported as "No report" and can never be cited.
- **Positions and plan contributions** use `speakInOrder`: all drafts start at once under `COUNCIL_CONCURRENCY` (default 4), and turns are presented strictly in council order. Drafting emits no events, so the log is the same as drafting one by one (`parallel-drafting.test.ts` checks this byte for byte for every preset and a 64-member council, in every mode). Challenges, defenses and replies depend on earlier turns and use `speakTurn`, which drafts and presents sequentially.
- **A turn** is: beat → engine draft → `enforceScope` (with up to `engine.repairAttempts` retries carrying `formatViolationsForRepair` feedback) → `agent:speaking_start` → `agent:scope_violation` audit events → word-by-word `agent:token`s of exactly the validated text → `agent:message` → `agent:deferral`s → `agent:speaking_end`.
- **Cross-examination** (debate) picks from `challengeCandidates`, at most one per position message and per challenger, up to `maxChallenges` (3). Every challenge gets a defense.
- **Goal plans:** each member contributes steps in its own lane (each step is a claim, so foreign-lane steps become deferrals), then links dependencies from its own steps only, then `buildExecutionPlan` (`plan-builder.ts`) merges, detects cycles, sorts and computes the critical path. `plan:synthesized` carries the result.
- **Summary:** `buildSummary` (`summary-builder.ts`) is deterministic. Every point restates a member's validated claim and cites its message id. No LLM is involved.
- **Failures:** an engine error in one turn becomes a recoverable `session:error` and the round continues. An unexpected orchestrator error becomes a fatal `session:error` and closes the session.

**Pacing** lives on the server. `BeatGate` (`beat-gate.ts`) is called with `beat()` before every observable unit (a sub-agent report, a turn), `delay()` inside a unit (token drip), and `whenRunnable()` before engine work. Pausing therefore stops LLM spend. `step()` grants exactly one beat while paused. Base timings are in `DEFAULT_TIMING` (45 ms per word, 300 ms per sub-agent report, 500 ms between turns) and are multiplied by `TIMING_SCALE`; speed comes from the client (`MIN_SPEED`..`MAX_SPEED` in `shared`).

### Head of Council (`src/head/`)

Every session has a Head of Council: a session-level agent that is not a member. The user talks to it in a private chat (`POST /sessions/:id/head` → `CouncilSession.askHead`), accepted whenever the session is open, one question at a time (409 `HEAD_BUSY`). Its turn runs beside the round in its own task, so it can answer mid-round; `settled()` and `close()` wait for it.

- **Brains** (`HeadBrain` in `types.ts`): `RuleHeadBrain` (`rule-head.ts`) is the demo Head, a deterministic interpreter for fixed requests ("summarise", "ask X about P", "1-on-1 with X", "pause"…), used by the mock engine and whenever an engine brings no Head. `LlmHeadBrain` (`llm-head.ts`) is an action loop of up to 6 schema-constrained steps (`OUTPUTS.headStep`: reply, `read_messages`, `ask_members`, `floor`), with the session digest rebuilt each step. `LlmCouncilEngine` gets it with a separately budgeted client (`HEAD_TOKEN_BUDGET`), and it runs on `headModelOf(council)` (the Head's model, else the members').
- **Tools** (`HeadTools`, lent by the session): `digest()`, `readMessages()` and `summary()` are pure functions of the session view (`digest.ts`); `askMembers()` emits `head:directed` and runs the members' replies exactly like a user message (trigger `{ kind: 'user', from: <Head name> }`, `session:exchange` bracket, guardrail, pacing gate, hand-raises after a spotlighted reply); `act()` checks `COMMAND_RULES`, emits `head:acted`, then calls `spotlight`, `invite`, `dismissPing` or `setPacing`. Closing is never available to it. Both refuse with an explanation, not an error, when the floor is not open.
- **Output:** `head:replied` keeps only citations that name messages in the transcript or sources. Members hear directives in their awareness; the chat never reaches them.

### Sources: links and web search (`src/web`)

Pages the council reads become sources (`source:added`, `src-N`), with their text in the event log so replays and exports keep what the agents saw.

- **Links** (`link-reader.ts`): `CouncilSession.readLinks` finds the links in the prompt (before the sub-agents start), in a floor message (before the members answer) and in a question to the Head (before its turn), at most 5 per message and 20 per session, each read once. Sessions get a `LinkReader` only when a signed-in user started them, so guests cannot make the server fetch anything.
- **Fetching** (`safe-fetch.ts`): http(s) only, no credentials; every DNS answer must be a public address (private, loopback, link-local, metadata, reserved and IPv4-mapped forms are refused), and the connection is pinned to the checked address so DNS rebinding cannot swap it; redirects are followed by hand and re-checked (5 at most); 10 s and 2 MB caps; gzip/deflate/br. `WEB_FETCH_ALLOW_PRIVATE=true` lifts the address check for local tests.
- **Text** (`page-text.ts`): parse5 parses HTML; the article (or `main`) is read when it has substance, else the body without navigation, headers, footers, forms, scripts and hidden elements. Plain text, Markdown, CSV and JSON are read as they are; PDFs and binaries fail with a reason the user sees.
- **Use:** prompts show each member the sources it can see (`canSeeSource`: links are shared, search results belong to the finder's member) within a character budget, and sub-agents the links. Claims cite them in `citationsToSources`; the guardrail strips citations of sources the speaker cannot see or that failed, as a `repaired` violation. The Head sees every source in its digest, reads one in full with `read_messages`, and can cite source ids.
- **Web search** (council setting `web.search`, see [COUNCIL_CONFIG.md](COUNCIL_CONFIG.md)): `CouncilSession` turns the council's mode into the session's (`EngineSession.webSearch`), or `off` with a recoverable `WEB_SEARCH_UNAVAILABLE` error when the engine cannot search (`CouncilEngine.webSearch`; only `LlmCouncilEngine` over an OpenRouter client can). The OpenRouter client adds the `web` plugin (Exa, `max_results` 4) to requests that carry `webSearch`, which runs exactly one search per call, and reads the pages back from the reply's `url_citation` annotations (`LlmResponse.webSources`). The newer `openrouter:web_search` server tool was rejected: it ignored `max_uses` in testing, so cost was unbounded. Sub-agents search in both modes (`OUTPUTS.searchedFinding` adds `sourceUrls`); members search only for positions and replies to the user, and only in `everyone`. A retry for malformed JSON does not search again; the first search's pages are listed in its prompt instead. The response cache keys on `webSearch` and stores the pages, so replays keep them.
- **Found pages** (`src/orchestrator/found-pages.ts`): ids are handed out at presentation time, in event order. Every page a sub-agent found becomes a source of its member just before its `subagent:completed` (whose `sourceIds` are the pages it cites, else all it found); a member's draft cites found pages by URL, the guardrail checks them against the URLs its search returned, and only the cited ones become sources, just before the turn is spoken. A URL the member can already see (a link the user sent, or a page found earlier) keeps its id.

### Governance

Governance is mechanical: the model is told the rules, but the code enforces them after it answers.

| Concern             | Code                                                                      | Rule (details in [COUNCIL_CONFIG.md](COUNCIL_CONFIG.md))                                                                             |
| ------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Scope guardrail     | `apps/server/src/agents/scope-guardrail.ts` (`enforceScope`)              | Claims only on the speaker's own tags; a foreign-tag claim becomes a deferral to its owner; bad citations are stripped; max 8 claims |
| Deferral routing    | `packages/shared/src/governance/deferral.ts` (`resolveDeferral`)          | Speaker's out-of-scope rules first, then other members' signals; unroutable deferrals are dropped                                    |
| Hand-raises (pings) | `apps/server/src/orchestrator/domain-ping.ts` (`detectDomainPings`)       | Tier 1 is deterministic (watched tags and signal matches); tier 2 (`engine.confirmPings`, LLM only) may drop or reword, never add    |
| Cross-examination   | `packages/shared/src/governance/intersections.ts` (`challengeCandidates`) | B may challenge A's claim only if A owns the tag and B watches it                                                                    |
| Mentions            | `packages/shared/src/governance/mentions.ts` (`parseMentions`)            | Shared by the orchestrator and the web composer's autocomplete                                                                       |
| Awareness           | `apps/server/src/agents/awareness.ts` (`awarenessLines`)                  | Each prompt gets the newest transcript lines within a 6,000-character budget, derived from the view on demand                        |

Hand-raises are only evaluated on the spotlighted member's reply to a user message.

### Engines and the LLM layer

`CouncilEngine` (`src/engine/types.ts`) is the reasoning interface: `runSubAgent`, `draftPosition`, `draftChallenge`, `draftDefense`, `draftReply`, plan steps and links, and the optional `confirmPings`. `createEngineFactory` (`src/engine/engine-factory.ts`) returns one engine per session.

- **Mock** (`src/mock/mock-engine.ts`): the default. Every call derives its own seeded RNG (`cyrb53` → `mulberry32` in `seeded-rng.ts`) from the seed, council, prompt and call identity, so output is independent of call order. Text comes from template banks (`phrase-banks.ts`) filled with scope labels and the prompt's key phrases (`topic.ts`), so user-made councils work too. A `slipRate` of 0.15 makes it stray onto foreign tags so the guardrail path is visible.
- **LLM** (`src/engine/llm-engine.ts`): owns the prompts (`src/agents/prompt-builder.ts`) and parses replies with zod (`src/engine/llm/output-schemas.ts`). The client chain is:

```
LlmCouncilEngine ─▶ BudgetedLlmClient ─▶ CachingLlmClient ─▶ provider client
                    per-session cap      llm_cache, LLM_REPLAY   OpenRouter · OpenAI-compatible · Anthropic · Gemini
```

Council turns use the `council` tier; sub-agent runs and the tier-2 ping review use the `subagent` tier. A request may also carry an explicit `model`: the engine sets it from the council's own choices (`memberModelOf` / `subAgentModelOf` in `shared/src/schema/models.ts`), and otherwise the client's model for the tier applies.

**Which engine a session gets** is decided per user by `LlmAccessService` (`src/modules/llm-access/`): guests get the mock engine; a user with a saved OpenRouter key gets an OpenRouter client on that key, whose tier models are the user's default models or else the server defaults; otherwise, with `PLATFORM_KEY_FOR_USERS=true`, the server's `ENGINE_FACTORY`; otherwise the mock engine. The same service picks each user's assistant brain, verifies and seals saved keys (`src/auth/secret-box.ts`: AES-256-GCM, a key derived from `AUTH_SECRET` with HKDF, the user id bound in as associated data), and backs `/me/settings`, `/me/openrouter-key` and `/models` (`src/openrouter/`: the account API and the hour-long model catalogue cache, or `MODELS_FIXTURE` offline). The cache key is a sha256 over provider, model, prompts, schema, max tokens, seed and temperature. The budget counts only uncached tokens; `SESSION_TOKEN_BUDGET=auto` gives 20,000 per member plus 4,000 per sub-agent. Provider notes are in the README.

### Persistence (`src/persistence/`)

Drizzle schema in `schema.ts`, migrations in `apps/server/drizzle/`.

| Table            | Key                 | Contents                                                                                                                    |
| ---------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `councils`       | `id`                | JSONB config, `schema_version`, `is_preset` (presets are re-seeded on every boot), `owner_id` (null for presets)            |
| `sessions`       | `id`                | Council id and name (no foreign key), mode, prompt, seed, provider, stored status, `last_seq`, `owner_id` (null for guests) |
| `users`          | `id`                | Lower-cased unique `email`, `display_name`, scrypt `password_hash` (migration `0003_auth.sql`)                              |
| `auth_sessions`  | `id` (token sha256) | `user_id`, `expires_at`, `last_seen_at`. Cascades on user delete                                                            |
| `session_events` | `(session_id, seq)` | Append-only log: type, ts, JSONB payload. Cascades on session delete                                                        |
| `llm_cache`      | `key` (sha256)      | Provider response text, model and usage                                                                                     |
| `assistant_*`    | see §7              | Assistant conversations (with `owner_id`), messages and proposals (migration `0002_assistant.sql`)                          |

`owner_id` columns (migration `0004_ownership.sql`) reference `users` with `ON DELETE CASCADE`: deleting an account deletes its councils, sessions and chats.

Stored statuses are `running`, `awaiting_user`, `closed` and `interrupted`. `busy` is never stored.

`EventPersister` (`event-persister.ts`) is write-behind: it batches up to 100 events or 50 ms, keeps one batch in flight, and derives the stored status from the batch's last lifecycle event. `SessionsRepository.appendEvents` writes each batch in one transaction that only succeeds if `sessions.last_seq = first - 1`, so the stored log can never have a gap. After a failed write the persister stops, rather than store a partial tail.

### SSE

`GET /sessions/:id/stream` writes to the raw Fastify reply (`reply.hijack()`), not Nest's `@Sse()`. It replays events after `Last-Event-ID` or `?after=`, subscribes for live events, de-duplicates by seq, sends a `: keep-alive` comment every 15 s, and ends with `event: end` once the session can produce nothing more. `SseConnection` (`modules/sessions/sse.ts`) queues frames while the socket is under backpressure.

### Configuration

All env vars are parsed once at boot by the zod schema in `src/config.ts`; invalid or missing values fail fast with every problem listed. `.env.example` documents each one. The groups are: database (`DATABASE_URL`, `AUTO_MIGRATE`; `DATABASE_URL_TEST` is read by tests), LLM (`LLM_PROVIDER`, `COUNCIL_MODEL`, `SUBAGENT_MODEL`, provider keys and base URLs, `LLM_TEMPERATURE`, `LLM_REPLAY`, `SESSION_TOKEN_BUDGET`, `HEAD_TOKEN_BUDGET`), links (`LINK_READING`, `WEB_FETCH_ALLOW_PRIVATE`), accounts (`SIGNUP_ENABLED`, `TRUST_PROXY`), server (`SERVER_PORT`, `SERVER_HOST`, `WEB_ORIGIN`, `TIMING_SCALE`, `SESSION_IDLE_TIMEOUT_MINUTES`, `COUNCIL_CONCURRENCY`, `SUBAGENT_CONCURRENCY`), and web (`VITE_API_URL`, baked in at build time; `VITE_E2E=1` exposes `window.__aether`).

## 4. Web (`apps/web`)

### Routes (`src/routes/`)

| URL                           | File                              | Purpose                                                                                  |
| ----------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------- |
| `/`                           | `index.tsx`                       | Start page: pick council and mode (kept in `?council=&mode=`), preview the hall, convene |
| `/sessions`                   | `sessions.index.tsx`              | Recent sessions: open, replay, download JSON / MD / HTML                                 |
| `/sessions/$sessionId`        | `sessions.$sessionId.tsx`         | Live session: hall, transcript, floor panel, plan view, pacing, export menu              |
| `/sessions/$sessionId/replay` | `sessions.$sessionId_.replay.tsx` | Replay of a stored session, loaded through the JSON export (`ssr: false`)                |
| `/replay`                     | `replay.tsx`                      | Replay a downloaded archive file locally; nothing is uploaded                            |
| `/councils`                   | `councils.index.tsx`              | Your councils and the templates, with Clone / Edit / Convene                             |
| `/councils/$councilId`        | `councils.$councilId.tsx`         | One council in detail, with the models it names                                          |
| `/councils/new`               | `councils.new.tsx`                | Editor for a new council; `?from=<id>` starts from a copy. Signed in only                |
| `/councils/$councilId/edit`   | `councils.$councilId_.edit.tsx`   | Editor for your council; a preset redirects to `/councils/new?from=<id>`. Signed in only |
| `/assistant`                  | `assistant.tsx`                   | The assistant full page: conversation list, conversation, live council preview (§7)      |
| `/login`, `/signup`           | `login.tsx`, `signup.tsx`         | Sign in / create an account; `?redirect=<path>` returns there (same-site paths only)     |
| `/settings`                   | `settings.tsx`                    | Model access, the user's OpenRouter key, default models. Signed in only                  |

`__root.tsx` holds the document shell and navigation. Its `beforeLoad` puts the account into the router context (`context.auth`, read with `useAuth()` / `useCurrentUser()` from `src/auth/auth.ts`); guarded routes use `beforeLoad: requireSignedIn`, which redirects guests to `/login?redirect=…`. The browser asks `GET /auth/me` once and reuses the answer until signing in or out (`afterAccountChange` forgets it, resets the assistant store and invalidates every route); during SSR it is asked per request. API calls send credentials (`credentials: 'include'`, `EventSource` with `withCredentials`), and server-side loaders forward the incoming request's `cookie` header, so private councils and sessions render on the server too. Model pickers (`src/ui/models/ModelPicker.tsx`) are ARIA comboboxes over `GET /models`, fetched once per page load; their list is portalled to `document.body` so panels cannot clip it. `routeTree.gen.ts` is generated by the TanStack Start Vite plugin; do not edit it. The trailing `_` in a file name opts that route out of its parent's layout. Route loaders call the typed client in `src/net/api.ts`. TanStack Start is used only as a frontend; it has no server functions with business logic.

### Live session state

- `src/state/session-store.ts`: a zustand store holding `sessionId`, `view`, connection state, the selected member and the transcript tab. `applyEvents` folds batches through the shared `applyEvent` and drops events from another session.
- `src/net/session-stream.ts`: wraps `EventSource`, validates each event with `CouncilEventSchema`, and delivers them in one batch per animation frame, so a token flood causes one render per frame. An unknown event is a hard error.
- `src/state/use-session-connection.ts`: opens the stream after the snapshot's `lastSeq`. The reducer ignores events at or below `lastSeq` and records the first sequence gap in `view.seqGap`. On a gap the hook refetches `GET /sessions/:id`, re-hydrates (keeping the selection and tab) and reconnects.
- Agent HUD status (`idle`, `consulting`, `speaking`, `listening`, `flagged`) is derived by `selectAgentStatus` in `shared`, never stored. `selectFloorOpen` mirrors the server's `awaiting_user` rule, so the UI never offers a command the server would refuse.

### Summary and citations (`src/ui/summary/`)

`SummaryPanel` renders `view.summary` (from `summary:synthesized`): the chair's points, then one card per member, previewing six members with a "Show all" toggle. Each citation chip is labelled with the cited message's author, looked up through `view.messageIndex`. A click calls `onShowMessage(messageId)`. The page answers by switching the transcript to **All council**, expanding the drawer and passing `TranscriptDrawer` a `jumpRequest` `{ messageId, nonce }`. The log scrolls to the message and highlights it on the next frame. Each nonce is honoured once, so a later tab switch that remounts the log does not replay an old jump.

### Head of Council (`src/ui/head/`)

`HeadPanel` renders `view.head.chat` and asks through `sessionCommands.askHead`; it is read-only (and hidden when empty) without `onAsk`, which is how ended sessions and replays use it. `splitCitations` turns `[msg-N]` references in a reply into links that open the transcript (`onShowMessage`) and `[src-N]` references into source chips, and only citations not linked inline are listed as chips. `SummaryPanel` takes the latest Head summary as `headSummary`. Transcript entries `head_directive` / `head_action` render in `TranscriptEntry.tsx`; the hall gets `head={{ name, active: view.head.working }}` (2D badge in `Hall2D`, 3D `HeadCrown`). The Head's colour is `--color-head` (mirrored as `HEAD_COLOR` for the 3D scene).

### Sources (`src/ui/sources/`)

`SourcesPanel` lists `view.sources` under the hall (live and in replays) once there are any: id, title linking to the page (new tab, `noopener noreferrer`), site, origin (`sourceOrigin`: a link in the prompt or a message, or found by a member or one of its sub-agents), the text the agents read behind a disclosure, and the reason a read failed. `SourceChip` / `SourceChips` render cited sources wherever ids appear: claims (`AgentEntry.citationsToSources`), findings (`FindingEntry.sourceIds`), Head replies and the Head summary; `TranscriptDrawer` builds one `sourceLookup` per view for its entries. `LinkHint` sits under the prompt, floor and Head composers and says what will happen to the links typed (`linkHint`, using the shared `extractLinks` and limits); routes pass `readsLinks` (signed in), and composers without it show no hint. The council editor's **Web** section sets `web.search` (`setWebSearch`), and `WebSearchBadge` shows in the session header when `provider.webSearch` is set.

### Hall: 3D with a 2D fallback

`HallStage` (`src/scene3d/HallStage.tsx`) takes the same props as `Hall2D` (`src/ui/hall/Hall2D.tsx`). Server rendering and first paint always show the 2D hall. On the client, `useWebGLSupport` (`src/scene3d/webgl.ts`) decides, then `Hall3D` is loaded with `React.lazy`, so three.js lives only in that chunk. `SceneErrorBoundary` and `webglcontextlost` fall back to 2D for the rest of the page's life. The 3D / 2D toggle is stored in `localStorage` (`aether:hall-view`); `?view=2d` forces 2D. Seat positions come from `src/scene3d/layout.ts`, shared by both views. `hall-state.ts` maps a `SessionView` to per-seat display state for both.

The 3D scene components (`Amphitheater`, `Dais`, `Podium`, `AgentTotem`, `SubAgentSwarm`, `SpeakerSpotlight`, `CameraRig`, `LabelProjector`) are in `src/scene3d/`. PLAN.md §5 describes them in detail.

### Replay (`src/ui/replay/`)

Replay never calls the server once the archive is loaded. `replay.ts` builds a timeline from real event timestamps, each gap clamped to 1 ms..1.5 s, and rebuilds the view through the shared reducer with checkpoints every 200 events, so seeking is fast. `use-replay.ts` drives play, pause, speed (0.5x to 16x), scrub and beat steps. `ReplayWorkspace.tsx` renders the same `HallStage`, `TranscriptDrawer`, `SummaryPanel`, `PlanView` and `SourcesPanel` as the live page. The archive contract (`SessionArchiveSchema`, format `aether-council-session` v1) lives in `packages/shared/src/archive/` and is shared with the server's JSON exporter.

### Council editor (`src/ui/editor/`)

`CouncilEditor.tsx` shows one draft as a form (`AgentEditor.tsx`, `fields.tsx`) and as raw JSON. Validation is the shared `parseCouncilConfig`, run live; issues are keyed by config path (`issues.ts`) and server-side 409 / 422 issues merge into the same list. `council-draft.ts` holds the pure cascading edits (renaming a member or tag updates every reference). Saving uses `POST` / `PUT /councils`.

## 5. Determinism and testing

**Determinism.** The mock engine is fully deterministic for a given seed, council and prompt. Parallel drafting does not change the log, because drafts emit no events and turns are presented in council order. LLM sessions are made reproducible by the event log (replay rebuilds the exact view) and by `llm_cache` with `LLM_REPLAY=1`, which serves only cached responses.

| Layer              | Where                              | Runs against                                                                                                                              | Command                          |
| ------------------ | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Unit (shared)      | `packages/shared/src/**/*.test.ts` | Nothing external                                                                                                                          | `pnpm test`                      |
| Unit (server)      | `apps/server/src/**/*.test.ts`     | In-process; orchestrator against the mock engine                                                                                          | `pnpm test`                      |
| Server integration | `apps/server/test/*.e2e.test.ts`   | Full Nest app on `aether_test` (`DATABASE_URL_TEST`), `TIMING_SCALE=0`; files run serially                                                | `pnpm test` (needs `pnpm db:up`) |
| Unit (web)         | `apps/web/src/**/*.test.{ts,tsx}`  | jsdom with Testing Library                                                                                                                | `pnpm test`                      |
| End to end         | `e2e/tests/*.spec.ts`              | Production builds: API on 8797 (`LLM_PROVIDER=mock`, `TIMING_SCALE=0.05`, test DB), web on 3100 (`VITE_E2E=1`); Chromium with SwiftShader | `pnpm e2e`                       |
| Live (opt-in)      | `apps/server/test/live/`           | OpenRouter, real tokens (`LIVE_LLM=1`)                                                                                                    | `pnpm test:live`                 |

`TIMING_SCALE=0.05` in E2E keeps sessions fast while pause, step and streaming stay observable. `e2e/global-setup.ts` and `apps/server/test/harness.ts` empty session tables and user councils before runs. 3D assertions read `window.__aether` (seats, statuses, camera pose, floor, quality, orbs) rather than pixels.

## 6. Where to change things

| If you want to                                      | Look at                                                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Add or change an event                              | `packages/shared/src/events/protocol.ts`, then `reducer/session-reducer.ts`, then [EVENT_PROTOCOL.md](EVENT_PROTOCOL.md)  |
| Change the council schema or a governance invariant | `packages/shared/src/schema/council.ts`, [COUNCIL_CONFIG.md](COUNCIL_CONFIG.md)                                           |
| Edit a built-in council                             | `packages/shared/src/presets/*.ts` (re-seeded on server boot)                                                             |
| Change round order, phases or command rules         | `apps/server/src/orchestrator/council-session.ts`                                                                         |
| Change pause, step or speed behaviour               | `apps/server/src/orchestrator/beat-gate.ts`, `DEFAULT_TIMING` in `council-session.ts`                                     |
| Change what counts as out of scope                  | `apps/server/src/agents/scope-guardrail.ts`, `packages/shared/src/governance/deferral.ts`                                 |
| Change hand-raise detection                         | `apps/server/src/orchestrator/domain-ping.ts`, `packages/shared/src/governance/signals.ts`                                |
| Change prompts or LLM output parsing                | `apps/server/src/agents/prompt-builder.ts`, `apps/server/src/engine/llm/output-schemas.ts`                                |
| Add an LLM provider                                 | `apps/server/src/engine/llm/` (implement `LlmClient`), `engine-factory.ts`, `config.ts`, `.env.example`                   |
| Change mock output                                  | `apps/server/src/mock/` (`mock-engine.ts`, `phrase-banks.ts`)                                                             |
| Add an env var                                      | `apps/server/src/config.ts`, `.env.example`                                                                               |
| Change the database schema                          | `apps/server/src/persistence/schema.ts`, then `pnpm --filter @aether/server db:generate`                                  |
| Add an HTTP route                                   | The module's controller under `apps/server/src/modules/`, `apps/web/src/net/api.ts`, README route table                   |
| Change an export format                             | `apps/server/src/modules/export/renderers/`; the archive schema is in `packages/shared/src/archive/`                      |
| Change how a member looks in the hall               | `apps/web/src/ui/hall/hall-state.ts` (both views), `Hall2D.tsx`, `apps/web/src/scene3d/`                                  |
| Change the transcript, floor, summary or plan view  | `apps/web/src/ui/transcript/`, `ui/floor/`, `ui/summary/`, `ui/plan/`                                                     |
| Change stream or resync behaviour                   | `apps/web/src/net/session-stream.ts`, `apps/web/src/state/use-session-connection.ts`                                      |
| Change replay timing or controls                    | `apps/web/src/ui/replay/`                                                                                                 |
| Change the council editor                           | `apps/web/src/ui/editor/`                                                                                                 |
| Add or change an assistant tool                     | `packages/shared/src/assistant/protocol.ts` (name, args), `apps/server/src/assistant/tools.ts`, `prompt.ts`, ASSISTANT.md |
| Add a council edit operation                        | `packages/shared/src/assistant/edits.ts` (and `diff.ts` if it needs a new diff line)                                      |
| Add or change a demo-mode command                   | `packages/shared/src/assistant/demo-commands.ts` (words), `apps/server/src/assistant/rule-brain.ts` (patterns, handler)   |
| Change what the assistant knows about the platform  | `apps/server/src/assistant/knowledge.ts`                                                                                  |
| Change the assistant's LLM loop or limits           | `apps/server/src/assistant/llm-brain.ts` (`LLM_BRAIN_DEFAULTS`), `prompt.ts`                                              |
| Change how proposals are confirmed                  | `apps/server/src/modules/assistant/assistant.service.ts`                                                                  |
| Change the assistant panel, cards or page           | `apps/web/src/ui/assistant/`, `apps/web/src/routes/assistant.tsx`                                                         |

## 7. The platform assistant

A conversational assistant that reads the platform and proposes changes, which the user confirms. User-facing behaviour, the demo command list and the API are in [ASSISTANT.md](ASSISTANT.md).

```
 web: AssistantHost (root) ─ AssistantPanel (drawer) ─┐
      /assistant (ConversationList · ConversationView ─┴─▶ POST /api/assistant/conversations/:id/messages
                  · ProposalPreview)                       { text, context: { route, councilId?, sessionId? } }
 server: AssistantService ── KeyedQueue (one turn or decision at a time per conversation)
   ├─ AssistantBrain: RuleAssistantBrain (mock) | LlmAssistantBrain (live provider)
   ├─ toolbox (tools.ts): read tools answer now; propose_* tools validate and store a proposal
   ├─ AssistantRepository ─▶ assistant_conversations · assistant_messages · assistant_proposals
   └─ confirm: staleness check (updatedAt) ─▶ CouncilsRepository / SessionsService (same rules as the API)
```

**Shared contracts (`packages/shared/src/assistant/`).** `protocol.ts` holds the zod schemas: page context, tool names and argument schemas, the LLM step (`{ say, tool, argumentsJson }`), proposals, messages, conversations and request/response bodies. `edits.ts` holds the pure council edit operations and `applyCouncilEdits`, which works on a copy, validates the result with `parseCouncilConfig`, reports cascades as notes and refreshes a generated description. `diff.ts` (`diffCouncils`) produces the member, lane and sub-agent diff that cards render. `defaults.ts` generates ids, colours, silhouettes, scope tags and signals for new members (`buildMember`, `buildCouncil`). `demo-commands.ts` is the canonical demo-mode command list.

**Server (`apps/server/src/assistant/`, `modules/assistant/`).**

- `brain.ts` defines `AssistantBrain.run(input) → { text, trace, proposal }`. `select-brain.ts` picks the brain from `LLM_PROVIDER`.
- `rule-brain.ts` is the deterministic interpreter: regex patterns per `DEMO_COMMANDS` intent, plus a handler that calls tools.
- `llm-brain.ts` is the action loop on the engine's `LlmClient` (council tier, behind `CachingLlmClient`). It has a step limit, a per-message `BudgetedLlmClient`, one repair retry for malformed steps, friendly error messages, and warn-level logging of failed calls. `prompt.ts` builds the system prompt (tool and edit docs, the council list and the page context) and the bounded history.
- `tools.ts` is the toolbox. Read tools return an observation and a one-line trace. `propose_*` tools build the after-state with the shared functions, validate it, refuse presets, and store a `pending` proposal with `before`, `after`, `diff`, `notes` and `baseUpdatedAt`.
- `knowledge.ts` is the platform knowledge the `explain` tool searches. `links.ts` builds in-app links.
- `assistant.service.ts` runs turns and decisions. Confirming re-reads the council: a different `updatedAt` (or a missing council) marks the proposal `stale` (409 `PROPOSAL_STALE`), and other failures mark it `failed`. Every decision appends an assistant message.

**Web (`apps/web/src/ui/assistant/`).** `assistant-store.ts` is a zustand store shared by the panel and the page: status, conversation list, active conversation (persisted in `localStorage`), the optimistic pending message, decisions in flight, errors with retry, and the previewed proposal. `AssistantHost` is mounted once at the root. It renders the panel, owns Ctrl/⌘+K and remembers the return path for "Open in panel". `page-context.ts` derives `{ route, councilId?, sessionId? }` from the router. `ConversationView` renders messages, trace chips and `ProposalCard`s (`CouncilDiffView` for edits). An applied proposal calls `router.invalidate()`, so the page behind reloads its data. The `/assistant` route adds `ConversationList` and `ProposalPreview` (the 2D hall and roster with New/Changed badges). `pickPreviewProposal` chooses the previewed proposal.

**Tests.** The shared edit engine and diff have exhaustive unit tests. The server tests script the LLM brain with a fake `LlmClient` (multi-step tool use, invalid arguments, refusal, budget, errors) and exercise the API against Postgres. The web components have jsdom tests. `e2e/tests/assistant.spec.ts` covers the flows in demo mode, and `a11y.spec.ts` scans the panel and the page.
