# AetherCouncil — Implementation Plan

> Status: **Rev 3, decisions locked** (TanStack Start frontend, Nest.js 12 on Fastify backend, Postgres, OpenRouter live tests, single local user, no per-phase file cap) · Toolchain: Node 26, pnpm 12, TypeScript 6.0 targeting ES2025 (typescript-eslint does not support TS 7 yet), Docker 29, Postgres 18 · Progress tracker: `docs/progress.html`

---

## 0. Architectural decisions (with rationale)

| #   | Decision                  | Choice                                                                                                                                                                                                                                                                                                  | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Repo shape                | **pnpm workspaces monorepo**: `packages/shared`, `apps/server`, `apps/web`, `e2e/`                                                                                                                                                                                                                      | One source of truth for types, schemas, the event protocol and the session reducer, shared by server and client.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| D2  | Frontend                  | **TanStack Start (frontend only) + React 19 + TypeScript + R3F 9 + drei + zustand + Tailwind**                                                                                                                                                                                                          | File-based type-safe routing (`/`, `/sessions/$sessionId`, `/councils`, `/councils/$councilId`) and route loaders for the council list and session history. Start's server functions are **not** used for business logic; all orchestration lives in the backend. The R3F `<Canvas>` is client-only (`ClientOnly` wrapper / lazy import), so SSR renders the HUD shell and the hall hydrates on the client.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| D3  | Backend                   | **Nest.js 12 (ESM) on the Fastify engine** (`@nestjs/platform-fastify`), a standalone service                                                                                                                                                                                                           | Nest modules give the backend enforced boundaries and DI (`CouncilsModule`, `SessionsModule`, `StreamModule`, `ExportModule`, `ProvidersModule`, `PersistenceModule`, `OrchestratorModule`); Fastify underneath keeps the overhead low. Three guardrails stop Nest from fighting the design: **(a)** validation uses an in-house `ZodValidationPipe` (`nestjs-zod` does not support Nest 12 yet), so zod stays the only schema system; **(b)** the SSE endpoint writes to the raw Fastify reply (`@Res()` + `reply.hijack()`) instead of `@Sse()` Observables, so `Last-Event-ID` replay, heartbeats and backpressure stay under our control; **(c)** orchestrator and governance logic stay framework-free TS classes, registered as Nest providers through factory functions, and their tests run without Nest. The build uses SWC (Nest CLI `-b swc`; `unplugin-swc` in Vitest), because esbuild does not emit decorator metadata. |
| D4  | Transport                 | **SSE (server→client) + REST commands (client→server)**                                                                                                                                                                                                                                                 | Stream is one-directional; SSE gives free reconnect with `Last-Event-ID`, which we use to replay from the event log. WebSockets buy nothing here.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| D5  | State model               | **Event-sourced sessions.** Every session is an append-only log of typed events; UI state = `reduce(events)` via a pure reducer in `shared`                                                                                                                                                             | Transcript, export, replay, reconnect and determinism all come out of one mechanism instead of four.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| D6  | Orchestration             | **Explicit session lifecycle + command-guard table** (`COMMAND_RULES` in `council-session.ts`); the round itself is a linear async flow. _Rev 4: replaces the XState v5 plan._                                                                                                                          | The flow is sequential (dispatch, sub-agents, round, cross-exam/linking, synthesis, then spotlight); the only real state-machine concern is which commands are legal when. A five-status enum with a tested guard table gives the same guarantees as XState without wrapping every async step in invoked actors, and with one less dependency.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| D7  | Pacing                    | **Server-side "beat gate"** (pause / step / speed live in the orchestrator, not the client)                                                                                                                                                                                                             | Pause actually stops LLM spend; Step means "advance one beat" (one sub-agent result or one speaking turn); all tabs see the same state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| D8  | Validation-before-display | Each claim is **generated → validated by scope guardrail → then dripped as `agent:token`s** at the current speed                                                                                                                                                                                        | Out-of-scope text never reaches the screen. Cost: slightly higher time-to-first-token, which pacing hides anyway.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| D9  | Persistence               | **Postgres 18 + Drizzle ORM** (`pg` driver, `drizzle-kit` migrations), run locally through `docker compose`                                                                                                                                                                                             | Tables: `councils` (JSONB config + `schema_version`), `sessions`, `events` (PK `(session_id, seq)`, JSONB payload, append-only), `llm_cache` (PK = request hash). Postgres gives JSONB queries over transcripts, safe concurrent writers, and later `LISTEN/NOTIFY` for multi-instance SSE fan-out. Tests run against a separate `aether_test` database.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| D10 | Validation                | **zod 4** schemas in `shared` for council configs, events, and LLM structured output                                                                                                                                                                                                                    | Same schema validates the JSON editor, the API, and model output.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| D11 | LLM layer                 | `LLMProvider` interface + adapters: **OpenRouter** (primary live provider; built on the OpenAI-compatible adapter with `baseURL=https://openrouter.ai/api/v1` plus optional `HTTP-Referer` / `X-Title` headers), **OpenAI-compatible** (OpenAI, Ollama, LM Studio), **Anthropic**, **Gemini**, **Mock** | Selected by `LLM_PROVIDER`; Mock is the default so it runs with no keys. OpenRouter is the provider used by the opt-in live smoke tests (`OPENROUTER_API_KEY`). Structured output goes through `response_format: json_schema` with `provider.require_parameters: true`, so requests only route to models that honor the schema; a tolerant JSON-extraction fallback plus the repair loop covers the rest.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| D12 | Model tiering             | Two env-configurable slots: `COUNCIL_MODEL` (strong model) and `SUBAGENT_MODEL` (cheap, fast model), which also serves the ping classifier                                                                                                                                                              | Sub-agent fan-out is 3–4× the call volume; it should use the cheaper model. On OpenRouter, any vendor's model can fill either slot.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| D13 | Camera                    | drei **`CameraControls`** (orbit/pan/zoom) instead of plain `OrbitControls`                                                                                                                                                                                                                             | Same interactions, plus interruptible animated transitions, so presets animate and user drag always wins.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| D14 | Avatars                   | **Procedural** sculpted totems built from primitives and physical materials, one silhouette per domain                                                                                                                                                                                                  | No asset licensing, tiny bundle, every agent stays distinct even with a custom council.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| D15 | TTS (optional)            | Browser **Web Speech API** with a per-agent voice profile (rate, pitch, voice hint), off by default                                                                                                                                                                                                     | Free, offline, and easy to mock.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| D16 | Auth                      | **None (local single-user)**; API keys live only on the server                                                                                                                                                                                                                                          | Matches the use case. Noted as a deployment gap in docs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| D17 | Council size              | **Up to 64 agents per council** (Rev 5, requested 2026-12-12: "tens of agents at the same time"). Turns are **drafted in parallel and spoken one at a time**.                                                                                                                                           | The hall seats large councils in a tiered amphitheater. Independent turns (positions, plan contributions) start drafting together, bounded by `COUNCIL_CONCURRENCY` (default 4); sub-agents run under `SUBAGENT_CONCURRENCY` (default 8). Presentation stays strictly in council order, so the transcript, the 3D spotlight and the event log read as one speaker at a time, while a round takes roughly N / concurrency LLM round-trips instead of N.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

---

## 1. Directory tree

```
aether-council/
├─ package.json / pnpm-workspace.yaml / tsconfig.base.json / eslint.config.js / .env.example / docker-compose.yml (postgres:18)
├─ packages/shared/src/
│  ├─ schema/          council.ts (CouncilConfig, CouncilAgent, SubAgent, ScopeItem…), plan.ts, llm-output.ts
│  ├─ events/          protocol.ts (discriminated union + zod), envelope.ts
│  ├─ reducer/         session-reducer.ts (pure: events → SessionView), selectors.ts
│  ├─ governance/      intersections.ts, mentions.ts (shared by server + composer autocomplete)
│  └─ presets/         strategy-council.json (default 6), programming-council.json, design-council.json
├─ apps/server/src/
│  ├─ agents/          scope-guardrail.ts, awareness.ts, prompt-builder.ts
│  ├─ orchestrator/    council-session.ts (round + spotlight + command guards), beat-gate.ts, clock.ts,
│  │                   event-log.ts, domain-ping.ts, plan-builder.ts, summary-builder.ts,
│  │                   concurrency.ts, speech.ts
│  ├─ engine/          types.ts: the CouncilEngine interface (sub-agent runs, positions, challenges,
│  │                   defenses, replies, plan steps, plan links) that mock and LLM backends implement
│  ├─ engine/llm/      types.ts (LlmClient), openai-compatible-client.ts (+ OpenRouter), anthropic-client.ts,
│  │                   gemini-client.ts, caching-client.ts, budget.ts, output-schemas.ts, json.ts
│  ├─ engine/          llm-engine.ts (LlmCouncilEngine: prompting + parsing), engine-factory.ts
│  ├─ mock/            seeded-rng.ts, topic.ts (prompt key phrases), phrase-banks.ts, mock-engine.ts
│  ├─ persistence/     schema.ts (Drizzle), db.ts, councils-repository.ts, sessions-repository.ts (sessions + event log),
│  │                   event-persister.ts (ordered write-behind batches); migrations in apps/server/drizzle/
│  ├─ modules/         persistence/, councils/, sessions/ (service, controller, raw-reply SSE in sse.ts), export/
│  │                   (renderers/ json.ts, markdown.ts, html.ts), health/
│  │                   (each: *.module.ts, *.controller.ts, *.service.ts, dto/ as zod schemas)
│  ├─ common/          zod-validation.pipe.ts, exception filters
│  ├─ app.module.ts
│  └─ main.ts          NestFactory + FastifyAdapter, CORS for the web origin, shutdown hooks
├─ apps/web/src/                (TanStack Start, frontend only)
│  ├─ routes/          __root.tsx, index.tsx (hall + new session), sessions.$sessionId.tsx,
│  │                   councils.index.tsx, councils.$councilId.tsx
│  ├─ scene3d/         layout.ts (seat + sub-agent orbit layout shared by 2D and 3D); Phase 8–9 add Hall.tsx,
│  │                   Amphitheater, Dais, TopicCore, Podium, AgentTotem, SubAgentOrbs, PacketArcs,
│  │                   SpeakerSpotlight, Nameplate, StatusRing, CameraRig, quality.ts
│  ├─ ui/              header/ (AppHeader, ModeSwitcher, PacingControls, Badges, ServerStatus),
│  │                   compose/ (PromptComposer, sample prompts), council/ (CouncilPicker, AgentCard),
│  │                   hall/ (Hall2D: SVG hall, also the WebGL fallback; hall-state), transcript/
│  │                   (TranscriptDrawer, TranscriptEntry), labels.ts, ErrorPanel; Phase 10–12 add
│  │                   SpotlightPanel, PlanView, CouncilEditor/, ExportMenu
│  ├─ state/           session-store.ts (zustand over the shared reducer), use-session-connection.ts
│  └─ net/             api.ts (typed client, ApiRequestError), session-stream.ts (EventSource, validated,
│                      rAF-batched; resync on sequence gaps)
├─ e2e/                Playwright specs against production builds (mock engine, TIMING_SCALE=0.05)
└─ docs/               PLAN.md, ARCHITECTURE.md, EVENT_PROTOCOL.md, COUNCIL_CONFIG.md
```

---

## 2. Domain model and governance (the core of the product)

### 2.1 Council config schema (abridged)

```ts
CouncilConfig  { schemaVersion: 1, id, name, description, agents: CouncilAgent[] /* 2..64 */ }
CouncilAgent   { id, name, roleTitle, color, avatar: { shape }, voice?: VoiceProfile,
                 scope: { in: ScopeItem[], out: OutOfScopeRule[] },
                 watches: ScopeTag[],          // other agents' tags whose claims affect MY domain
                 subAgents: SubAgent[] /* 2..4 */ }
ScopeItem      { tag: "sec.access", label, signals: string[] }   // signals feed ping detection + mock engine
OutOfScopeRule { topic, deferTo: AgentId }
SubAgent       { id, name, task, kind: "check"|"simulation"|"draft"|"estimate", scopeTags: ScopeTag[] }
```

**zod refinements:** each tag has exactly one owner; sub-agent `scopeTags ⊆ parent.scope.in`; every `deferTo` and `watches` entry resolves; no agent watches its own tags. The JSON editor shows these errors inline.

### 2.2 Scope enforcement, done mechanically rather than by prompt alone

1. **Structured output.** Agents return `{ claims: [{ text, scopeTag, citations: SubAgentId[] }], deferrals: [{ topic, toAgentId }] }`.
2. **Guardrail validator** (deterministic, `apps/server/src/agents/scope-guardrail.ts`): every `scopeTag` must be in the speaker's `scope.in`; citations may only reference the speaker's own sub-agents that have already reported; deferral targets must exist; at most 8 claims per turn.
   - A claim on **another agent's tag** is dropped and **converted into a deferral to that tag's owner**, so overreach becomes the canonical "Outside my scope" line instead of silent loss.
   - A bad citation is stripped and the claim is kept (`repaired`). Unknown or empty tags drop the claim (`dropped`).
   - A deferral with no target, or an unknown one, is routed by `resolveDeferral` (`packages/shared/src/governance/deferral.ts`): first the speaker's own out-of-scope rules, then the other agents' scope signals. A deferral nobody owns is dropped.
3. **Repair loop:** on a violation, retry once with the violation list attached. If the claim still fails, drop it and emit `agent:scope_violation`. That event is audit-only, recorded in the log and the export, and is never displayed as speech.
4. **Deferrals** render as the canonical line _"Outside my scope — deferring to {Agent}."_ (`formatDeferralLine`) and become `agent:deferral` events that the orchestrator can route.
5. **Context isolation.** Sub-agents see only the prompt and their parent's task brief, never other agents or other squads.

### 2.3 Cross-examination gate (Mode C)

Agent B may challenge claim _c_ by agent A **iff A owns `c.scopeTag` and `c.scopeTag ∈ B.watches`** (`canChallenge` / `challengeCandidates` in `packages/shared/src/governance/intersections.ts`; the orchestrator only picks from these candidates). B's rebuttal must itself carry B's own tags; the guardrail enforces this. A's defense may only use A's tags. Example: Execution watches `sec.controls`, so it can flag the timeline impact of an MFA requirement, but it cannot judge whether MFA is adequate.

### 2.4 Domain ping, or hand-raise (Mode B bystanders)

For each validated claim from the active speaker, every listener is evaluated in two tiers:

- **Tier 1 (deterministic, always on;** `apps/server/src/orchestrator/domain-ping.ts`**).** Severity per claim:
  - `critical`: the claim's tag is one the listener watches **and** the text hits the listener's own signals;
  - `notable`: the claim's tag is one the listener watches;
  - `info`: no watched tag, but the text hits at least 2 signals of one of the listener's scope items.

  The ping's `scopeTag` is the watched tag for watch-based pings, and the listener's own matched tag for signal-only pings. Signals match whole words, case-insensitively, with an optional plural suffix.

- **Tier 2 (LLM mode only, optional).** A cheap-model classifier confirms the ping and writes `reasonInScope`.

Pings are debounced to the strongest one per listener per speaker message, listeners with a raised hand are suppressed, and pings appear as `agent:domain_ping`. Listeners never speak unless the user clicks the badge, uses `@all`, or uses `@Name`. Mentions (`parseMentions`) resolve agent ids first, then a unique name, role-title or first-word handle (`@devils-advocate`, `@product-lead`); e-mail addresses never match, and `all` is a reserved agent id.

### 2.5 Observer awareness buffer

Each agent keeps a per-session buffer of the shared transcript. When it exceeds a token budget, it rolls up into a summary. Spotlight exchanges are appended to every agent's buffer, so an invited bystander already has the full context.

### 2.6 Determinism (requirement 7), with an honest caveat

- **Mock mode:** fully deterministic. Every call derives its own seeded stream (cyrb53 hash → mulberry32) from `(seed, councilId, prompt, purpose, agent/sub-agent/message)`, so output never depends on call order; sub-agents can finish in any order. Text comes from generic templates per sub-agent kind and turn type, filled from each scope item's label and the prompt's key phrases. That makes **user-built councils work in mock mode** with no per-tag hand-writing. Scope items the prompt actually touches are discussed first and lean towards higher severity. Tunable `slipRate` (default 0.15) sometimes strays onto another agent's tag, so the guardrail's foreign-claim → deferral path is visible in demos. Mock plan links only point to agents earlier in council order, so mock plans are acyclic.
- **LLM mode:** temperature 0 and `seed` where the provider accepts them (OpenAI-compatible, Gemini). Current Claude models reject sampling parameters, so the Anthropic adapter sends none. Hosted LLMs are **not** bit-reproducible, so reproducibility is guaranteed by (a) the event log, which replays a session exactly, and (b) the `llm_cache` table keyed on `sha256(provider, model, system, user, schema, maxTokens, seed, temperature)` with a `LLM_REPLAY=1` mode that never calls the provider.
- Every message records its citations, deferrals and the prompt hash.

### 2.7 Goal plan synthesis

- **Pass 1:** each agent emits `PlanStep { id, title, owner, scopeTag, acceptanceCriteria[], dependsOn[] }` for its own lane only.
- **Pass 2 (dependency linking):** each agent sees all other agents' step titles and may add `dependsOn` edges **from its own steps only**.
- **Builder (deterministic, no LLM):** merges the steps, detects cycles and reports them as plan issues instead of silently breaking them, topologically sorts, computes the critical path, and groups output by owner. Owner lanes never blend.
- **Problem and debate summary:** a "Chair" synthesizer that may only restate cited messages. Each summary sentence must reference message IDs, and the validator rejects uncited sentences.

---

## 3. Event protocol

Envelope: `{ seq, sessionId, ts, type, payload }`. `seq` starts at 1, is monotonic per session and doubles as the SSE `id`, which enables replay. Source of truth: `packages/shared/src/events/protocol.ts` (zod; every payload is a strict object).

| Event                                     | Payload                                                                                                                                                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `session:started`                         | mode (`problem` / `debate` / `goal`), prompt, council (full snapshot), seed, provider { kind, councilModel?, subAgentModel? }                                                                          |
| `session:phase`                           | phase (`dispatch`, `subagents`, `round`, `cross_exam`, `linking`, `synthesis`, `awaiting_user`, `spotlight`)                                                                                           |
| `session:pacing`                          | speed (0.25–4), paused                                                                                                                                                                                 |
| `subagent:working` / `subagent:completed` | councilAgentId, subAgentId, taskSummary / findingSummary, severity (`info` / `notable` / `critical`)                                                                                                   |
| `agent:speaking_start`                    | councilAgentId, messageId, turnKind (`position`, `challenge`, `defense`, `plan_contribution`, `spotlight_reply`, `invited`), isSpotlightDiscussion, inReplyToMessageId?                                |
| `agent:token`                             | councilAgentId, messageId, delta                                                                                                                                                                       |
| `agent:message`                           | councilAgentId, messageId, text, claims[] { text, scopeTag, citationsToSubAgents }, scopeTags, citationsToSubAgents (both must equal the distinct claim values; build with `buildAgentMessagePayload`) |
| `agent:speaking_end`                      | councilAgentId, messageId                                                                                                                                                                              |
| `agent:deferral`                          | councilAgentId, messageId, topic, toAgentId                                                                                                                                                            |
| `agent:scope_violation`                   | councilAgentId, messageId, attemptedTag, action (`repaired` / `dropped`), detail. Audit only                                                                                                           |
| `agent:domain_ping`                       | councilAgentId, reasonInScope, scopeTag, severity, triggeredByAgentId, triggeringMessageId                                                                                                             |
| `agent:ping_resolved`                     | councilAgentId, resolution (`invited` / `dismissed` / `expired`)                                                                                                                                       |
| `crossexam:challenge`                     | challengerId, targetAgentId, targetMessageId, intersectingTag                                                                                                                                          |
| `spotlight:changed`                       | councilAgentId (null clears the spotlight)                                                                                                                                                             |
| `user:message`                            | messageId, text, targetAgentId (nullable), mentions[] (agent ids or `all`)                                                                                                                             |
| `session:exchange`                        | state `started` \| `settled`: brackets the council's answer to a user message or invitation; `settled` hands the floor back                                                                            |
| `plan:synthesized`                        | plan { goal, lanes by owner, order, criticalPath, issues }                                                                                                                                             |
| `summary:synthesized`                     | summary { per-agent sections, chair points }; every point cites message ids                                                                                                                            |
| `session:completed` / `session:error`     | — / code, message, recoverable                                                                                                                                                                         |

**Session view.** `applyEvent` / `reduceEvents` in `packages/shared/src/reducer` fold events into a `SessionView`. Agent HUD status (`idle`, `consulting`, `speaking`, `listening`, `flagged`) is always derived by `selectAgentStatus`, never stored. Replayed events (`seq <= lastSeq`) are ignored. The first sequence gap is recorded in `seqGap` so the client can resync. Producer mistakes, such as a token for a finished message, are kept in `anomalies` instead of crashing the UI.

**HTTP API:** full route table, status codes and error codes in `README.md` → _HTTP API_. Summary: CRUD + dry-run validation on `/councils` (presets are read-only), `POST /sessions`, `GET /sessions[/:id]`, commands `POST /sessions/:id/{spotlight,messages,invite,dismiss,pacing,close}`, `GET /sessions/:id/stream` (SSE), `GET /sessions/:id/export?format=json|md|html`.

**Streaming and persistence (Phase 5).**

- SSE frames are `id: <seq>` + `data: <event JSON>`. The stream replays after `Last-Event-ID` / `?after=`, tails live events (subscribe first, de-duplicate by seq), sends a heartbeat comment every 15 s and a final `event: end` once nothing more can arrive. Writes respect socket backpressure. Open streams are ended before the HTTP server closes on shutdown.
- Every event is written to `session_events` by an ordered write-behind persister (batches of up to 100 events or 50 ms). Each batch is one transaction that only applies if it continues the stored log exactly (`last_seq = first - 1`), so a gap is impossible.
- Live sessions stay in memory until closed or idle for `SESSION_IDLE_TIMEOUT_MINUTES`. Sessions that were live when the process stopped are marked `interrupted` on boot and served read-only from the database (stream, detail, export).

---

## 3b. LLM layer (Phase 6)

```
CouncilSession ─▶ LlmCouncilEngine ─▶ BudgetedLlmClient (per session) ─▶ CachingLlmClient (llm_cache) ─▶ provider client
                  prompts + parsing      fresh-token cap                     sha256(request) / LLM_REPLAY        OpenRouter · OpenAI-compatible · Anthropic · Gemini
```

- **One interface per layer.** Providers implement `LlmClient.complete(request)`: a single-turn, schema-constrained call returning raw text. `LlmCouncilEngine` implements `CouncilEngine`: it owns every prompt (`agents/prompt-builder.ts`) and parses replies with zod (`engine/llm/output-schemas.ts`). Lengths are clamped to protocol limits after parsing, so a verbose model can never produce an invalid event.
- **Structured output per provider:**
  - OpenAI-compatible: `response_format: json_schema` (strict).
  - OpenRouter: the same, plus `provider.require_parameters: true`.
  - Anthropic: `output_config.format`, with effort `medium` for council turns and `low` for sub-agents. Thinking stays at the model default; the system prompt is marked for prompt caching; `fallbacks: "default"` is set on models that support server-side refusal fallbacks.
  - Gemini: `responseJsonSchema`.

  Replies wrapped in prose or code fences are still accepted.

- **Repair.** The engine reports `repairAttempts = 1`, so the orchestrator re-asks once with `formatViolationsForRepair` feedback when the guardrail finds violations. Separately, a reply that is not valid JSON for the schema is retried once with the parse error.
- **Tier-2 hand-raises.** `confirmPings` asks the sub-agent model to keep only tier-1 candidates that genuinely touch the listener's lane, and to reword the reason in the listener's voice. It can drop or reword, never add. If it fails, tier-1 candidates stand and a recoverable error is shown.
- **Failure handling.** Refusals, truncation, empty replies, cache misses in replay mode and an exhausted budget are typed `LlmError`s. The orchestrator turns each into a recoverable error for that turn, so the round continues.

## 4. Session lifecycle and orchestration

```
status:  idle ─start→ running ─round done→ awaiting_user ⇄ busy (agents answering)      any ─close→ closed
round:   dispatch → subagents → round ─┬─(debate)→ cross_exam ─┐
                                       ├─(goal)──→ linking ────┤
                                       └─(problem)─────────────┴→ synthesis → awaiting_user ⇄ spotlight
```

| Command                    | Accepted in              | Effect                                                                                                                                |
| -------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `start`                    | idle                     | Runs the round.                                                                                                                       |
| `setPacing` / `step`       | any status except closed | Speed 0.25–4, pause/resume, one beat per step.                                                                                        |
| `spotlight(agent \| null)` | awaiting_user            | Others listen; clearing the spotlight expires raised hands.                                                                           |
| `sendUserMessage`          | awaiting_user            | Spotlighted agent replies, then `@mentioned` agents (`@all` = everyone); with no spotlight and no mention, the whole council replies. |
| `invite(agent)`            | awaiting_user            | A raised hand speaks on its slice (`invited` turn).                                                                                   |
| `dismissPing(agent)`       | awaiting_user, busy      | Lowers a hand.                                                                                                                        |
| `close`                    | any                      | Aborts in-flight engine calls, emits `session:completed`.                                                                             |

Commands in the wrong status throw `SessionCommandError` (`INVALID_STATE`, `UNKNOWN_AGENT`, `NO_PENDING_PING`, `EMPTY_MESSAGE`); Phase 5 maps these to HTTP 409/404/422.

- **Turns.** Each speaking turn: beat → engine draft → guardrail (with `engine.repairAttempts` retries carrying `formatViolationsForRepair` feedback) → `speaking_start` → audit `scope_violation`s → word-by-word `agent:token`s of exactly the validated text, including canonical deferral lines → `agent:message` → `agent:deferral`s → `speaking_end`.
- **Sub-agents** run in parallel (bounded by `SUBAGENT_CONCURRENCY`, default 8), but their reports are presented through a serial queue, one beat each, so pause/step stay predictable.
- **Parallel drafting.** Positions and plan contributions use `speakInOrder`. Every agent's draft, including the guardrail and any repair retry, starts immediately under a limiter (`COUNCIL_CONCURRENCY`, default 4). Turns are then presented one beat at a time in council order. Drafting emits no events, so the event log is identical to drafting one by one. Drafts still wait while the session is paused, apart from those already in flight. Turns that depend on earlier ones (challenges, defenses, replies) stay sequential. Engine calls wait while paused (no spend). A failed sub-agent is reported honestly ("No report: …") and is never citable.
- **Cross-examination** picks only from `challengeCandidates`, one per position message and at most one per challenger, up to 3; every challenge gets a defense from the target.
- **Goal plans**: plan contributions are speaking turns (each step is a claim, so foreign-lane steps become deferrals), then each agent links from its own steps only, then `buildExecutionPlan` stitches.
- **Failures.** An engine failure in one turn emits a recoverable `session:error` and the round continues; an unexpected orchestrator failure emits a fatal one and closes the session.
- Per-session token/cost budgets arrive with real providers in Phase 6.

---

## 5. 3D hall: implementation notes

**Built in Phase 8:**

- **Stage.** `HallStage` (`scene3d/HallStage.tsx`) takes the same props as `Hall2D`.
  - Server rendering and the first paint show the 2D hall. `useWebGLSupport` resolves on the client, then `Hall3D` loads lazily; three.js lives only in that chunk.
  - `SceneErrorBoundary` and `webglcontextlost` both fall back to 2D for the rest of the page's life.
  - A 3D / 2D toggle is stored in `localStorage`, and `?view=2d` forces the fallback.
- **World.** `world.ts` scales the shared `seatLayout` (inner radius 7 m) and raises each amphitheater row by 0.55 m. `cameraPose()` sizes the overview to the hall (horizontal fit at fov 42° and 16:10) and computes the Focus and Table poses.
- **Chamber.** `Amphitheater.tsx` draws the floor with concentric and radial inlay, extruded 224° row sectors, a colonnade and a curved back wall. `Dais.tsx` draws the platform and holo-table, and the topic core takes its form from the mode (facets / duel / lattice) and its colour from the phase.
- **Stations.** `Podium.tsx` and `AgentTotem.tsx` give each member a podium with an agent-colour trim and one of 8 sculpted silhouettes (`avatar.shape`). A floor status ring is idle / consulting (a rotating 270° arc) / speaking (pulse plus a warm point light) / listening / flagged, and the selected member gets an accent ring.
- **Labels.** Nameplates and the hover/focus tooltip are one DOM overlay. `LabelProjector` projects anchors each frame and writes transforms directly, with no React re-render. drei `Html` per seat was heavier, and in this build it dropped the first label.
- **Camera.** `CameraRig.tsx` uses drei `CameraControls` (orbit, pan, zoom, clamped polar angle). Presets come from `camera-store.ts`, and user drags win until the next request. `CameraPresets` appears in the command bar only while 3D is active.
- **Access and tests.** A visually hidden button per seat mirrors the 2D hall's `data-agent-id` / `data-status`. Builds with `VITE_E2E=1` expose `window.__aether` (seats, statuses, selection, camera pose, frame count). Playwright runs Chromium with SwiftShader.

**Phase 9 (done)** builds on this:

- **Sub-agents.** `SubAgentSwarm.tsx` draws every orb and packet with two instanced meshes (one draw call each, even at 64 members × 4 sub-agents). Orbs circle each member at head height: dim when idle, consulting colour with a pulse while working, the member's colour tinted by severity when done. Packets fly out along arcs while a sub-agent works and return once when it finishes.
- **Floor.** `SpeakerSpotlight.tsx` puts a volumetric cone and a dashed beam from the topic core on whoever holds the floor: the speaker, otherwise the member in the spotlight discussion (warm while speaking, cool while waiting).
- **Listeners and hands.** Listening members turn toward the speaker (`yawToward` / `approachAngle` in `motion.ts`). A raised hand shows as an amber badge above the figure and a ✋ on the nameplate.
- **Labels.** `declutterLabels` (`label-layout.ts`) lifts nameplates that would overlap; nearer labels keep their place.
- **Quality.** Tiers are high (DPR up to 2, shadows, bloom), medium (DPR up to 1.5, shadows) and low (DPR 1, no shadows or bloom). Mobile or fewer than 4 cores starts at medium. drei `PerformanceMonitor` moves between tiers, and `?quality=high|medium|low` pins one.
- **Tests.** `__aether` also reports `floor`, `quality` and `orbs`.

**Phase 10 (done): the user's floor.**

- **Floor state.** The server brackets every answer to a message or invitation with `session:exchange` (`started` / `settled`). The reducer keeps `view.responding`, and `selectFloorOpen` (round over, not responding, nobody speaking, session open) mirrors the server's `awaiting_user` command status, so the UI never offers a command the server would refuse.
- **Floor panel** (`ui/floor/`). Shown once the opening round ends. It holds:
  - a spotlight picker (also **Discuss 1-on-1** on a member's card), and **End 1-on-1**;
  - the raised-hands queue, oldest first, with **Invite** (needs the open floor) and **Dismiss** (also allowed while the council answers);
  - the composer: Enter sends, Shift+Enter adds a line. `@` opens a keyboard-driven autocomplete (`suggestMentions`). A preview line names who will answer, using the orchestrator's rule (the spotlighted member first, then mentions, `@all` = everyone, nobody named = the whole council), and flags handles that match no member.
- **1-on-1 context.** The spotlighted member's card (scope, out-of-scope wall, live sub-agent statuses) stays pinned, and starting a 1-on-1 switches the transcript back to **All council** so mentioned and invited replies stay visible.
- **Plan view** (`ui/plan/`). `layoutPlan` places one swimlane per owner and orders steps by dependency depth, so every edge points rightward. Cycle members go in a trailing column, and dangling dependencies are skipped and listed as issues. Cross-lane edges are solid, in-lane edges dashed, and the critical path gold. Selecting a step shows its acceptance criteria, what it depends on, what it unblocks, and its sources.

**Phase 11 (done): council editor.**

- **Routes.** `/councils/new` (blank, or `?from=<id>` for a copy under a fresh id) and `/councils/$councilId/edit` (user councils; a built-in council redirects to a copy). The councils list and detail pages link to both, and the start page's picker links to **Create or import a council**.
- **One draft, two views** (`ui/editor/`). The form and the JSON tab edit the same draft. JSON the form cannot render (wrong shape) keeps the Form tab locked until fixed, and syntax errors report line and column. Validation is the shared `parseCouncilConfig`, run live, so every governance invariant (unique ids, one owner per tag, sub-agent tags within the parent's lane, watches on existing foreign tags, deferrals to real members) shows inline by config path. Server-side 409/422 issues merge into the same list.
- **Cascading edits** (`council-draft.ts`, pure and unit-tested): renaming a member repoints deferrals to it; renaming or removing a tag follows it into the member's sub-agents and other members' watches; removing a member drops deferrals to it and watches on its tags. New members, scope items and sub-agents get collision-free ids and tags.
- **Persistence.** Create (`POST`), save (`PUT`), delete (`DELETE`), import from a file, export to a download, and an unsaved-changes guard on leaving the page. CORS now allows `PUT` and `DELETE` (`@fastify/cors` defaults to `GET`/`HEAD`/`POST`), with a preflight regression test.

**Phase 12 (done): exports and replay.**

- **Archive schema in `shared`.** `SessionArchiveSchema` / `parseSessionArchive` moved from the server's JSON renderer to `packages/shared/src/archive/`, so the server (which writes archives) and the web app (which replays them) validate the same contract: format `aether-council-session` v1, `session:started` first, one session id, strictly increasing `seq`.
- **Replay engine** (`apps/web/src/ui/replay/`, client-only). The replay plays the event log back through the shared reducer, so it rebuilds exactly the view the live session had. It never calls the server. Replay time follows real gaps between event timestamps, clamped to 1 ms–1.5 s, so long silences are shortened and same-millisecond events still play one at a time. The controls are play / pause, speeds 0.5x–16x, a scrubber with phase marks, beat steps (token deltas are skipped) and jumps to the start or end. Seeking rebuilds from checkpoints taken every 200 events.
- **Routes.**
  - `/sessions` lists recent sessions with Open, Replay and JSON / MD / HTML downloads.
  - `/sessions/$sessionId/replay` loads the stored log via the JSON export.
  - `/replay` opens a downloaded archive file locally; nothing is uploaded.
  - The session header gains **Replay** and an **Export** menu, and the main nav gains **Sessions**.

## 6. Phased delivery

Each phase ends with typecheck, lint and tests passing, a commit, and a stop for your approval.

|  Phase | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                               | Exit criteria                                                                                                                        |
| -----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
|  **0** | Foundation: `git init`, feature branch, pnpm workspace, TS project references, ESLint flat config + Prettier, Vitest, Playwright skeleton, `docker-compose.yml` (Postgres 18 with dev and test databases), `.env.example`, root scripts (`dev`, `db:up`, `db:down`, `check`, `test`, `e2e`; `db:migrate` arrives with the schema in Phase 5), skeleton `shared` / `server` (Nest + Fastify health endpoint) / `web` (TanStack Start shell) packages | `pnpm check` is green on empty packages; `pnpm db:up` reports Postgres healthy                                                       |
|  **1** | `shared`: council schema + refinements, event protocol, session reducer, selectors, 3 council presets                                                                                                                                                                                                                                                                                                                                               | Reducer and schema unit tests; every preset validates                                                                                |
|  **2** | Governance core: guardrail validator, intersection matrix, deferral resolver, mention parser, tier-1 ping detector                                                                                                                                                                                                                                                                                                                                  | Table-driven tests covering every rule in §2.2–2.4                                                                                   |
|  **3** | Mock engine behind the `CouncilEngine` interface: seeded RNG, prompt key-phrase extraction, generic template banks, sub-agent findings, positions, challenges, defenses, replies, plan steps and links                                                                                                                                                                                                                                              | Snapshot tests prove identical output for identical seeds                                                                            |
|  **4** | Orchestrator: session lifecycle + command guards, beat gate, round runner, cross-exam, spotlight + bystanders + pings, plan builder (DAG, cycles, critical path), cited summary                                                                                                                                                                                                                                                                     | Full sessions in all 3 modes plus spotlight, run in-process against Mock                                                             |
|  **5** | Server: Nest modules on Fastify, zod-pipe DTOs, raw-reply SSE with `Last-Event-ID` replay, command routes, Drizzle schema + migrations, Postgres repos (event append in a transaction with `seq` allocation), exports (JSON, MD, self-contained HTML)                                                                                                                                                                                               | API integration tests against `aether_test`, including reconnect-mid-session replay                                                  |
|  **6** | LLM providers: interface, OpenAI-compatible base, OpenRouter (primary), Anthropic, Gemini, structured output, repair loop, Postgres-backed cache + replay, budgets, tier-2 ping classifier                                                                                                                                                                                                                                                          | Adapter tests against recorded fixtures; an opt-in **OpenRouter** live smoke test (`LIVE_LLM=1`), which runs one full Mode A session |
|  **7** | Web foundation: TanStack Start app (frontend only), routes + loaders, client-only Canvas boundary, SSE client, zustand store on the shared reducer, HUD shell (command bar, composer with samples, transcript drawer with filters), WebGL detection + `Hall2D`                                                                                                                                                                                      | Mock session fully usable in 2D; SSR renders the HUD without touching WebGL                                                          |
|  **8** | 3D hall I: amphitheater, dais, lighting, seat layout, totems, nameplates, status rings, camera rig + presets, hover and select                                                                                                                                                                                                                                                                                                                      | Layout unit tests; scene renders in Playwright (SwiftShader)                                                                         |
|  **9** | 3D hall II: sub-agent orbs, packet arcs, speaker spotlight, listener orientation, topic-core morphs, hand-raise badges, quality tiers and bloom                                                                                                                                                                                                                                                                                                     | `__aether` state assertions; FPS sanity check                                                                                        |
| **10** | Spotlight panel: in/out scope display, sub-agent live statuses, direct chat, `@all` / `@Name`, invite pinged agent, Plan view (lanes + DAG)                                                                                                                                                                                                                                                                                                         | E2E: Mode B flow end to end                                                                                                          |
| **11** | Council editor: form + raw JSON tabs with inline zod errors, add/remove agents and sub-agents, save / load / import / export, council picker at session start                                                                                                                                                                                                                                                                                       | E2E: create a council, run a session with it                                                                                         |
| **12** | Exports and replay UI: export menu, open a past session and replay it at any speed                                                                                                                                                                                                                                                                                                                                                                  | E2E: export files validate; replay matches the original                                                                              |
| **13** | Hardening and docs: README (setup, `.env`, testing all 3 workflows), ARCHITECTURE.md, EVENT_PROTOCOL.md, COUNCIL_CONFIG.md, a11y pass on the HUD, **independent QA sub-agent review** (per CLAUDE.md §5)                                                                                                                                                                                                                                            | QA verdict green; all must-fix items resolved                                                                                        |

**Test strategy:** Vitest for `shared`, `server` and web logic (reducer, layout, SSE client). Playwright E2E runs against the Mock provider with a fixed seed and `speed=instant`, using SwiftShader WebGL. A small set of screenshot smoke tests covers the hall, and nothing else relies on pixel-exact diffs.

---

## 7. Resolved decisions (Rev 2)

1. **Per-phase file cap:** waived for this project. Phases are sized by coherence, not by file count.
2. **Frontend:** TanStack Start, used only as the frontend (D2). **Backend:** Nest.js on the Fastify engine (D3, Rev 3).
3. **Live LLM provider for opt-in tests:** OpenRouter (D11).
4. **Persistence:** Postgres 18 + Drizzle, via docker compose (D9).
5. **Auth:** single local user, no login, for v1 (D16).

## 8. Environment variables (`.env.example`)

```
DATABASE_URL=postgres://aether:aether@localhost:5442/aether
DATABASE_URL_TEST=postgres://aether:aether@localhost:5442/aether_test
LLM_PROVIDER=mock                 # mock | openrouter | openai | anthropic | gemini
OPENROUTER_API_KEY=
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
COUNCIL_MODEL=                    # e.g. an OpenRouter model slug
SUBAGENT_MODEL=
LLM_REPLAY=0                      # 1 = serve only from llm_cache
SESSION_TOKEN_BUDGET=200000
SERVER_PORT=8787
VITE_API_URL=http://localhost:8787
```
