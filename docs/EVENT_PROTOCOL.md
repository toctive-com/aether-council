# Session event protocol

This is the reference for the event stream that describes a council session. The server keeps an append-only log of events for each session. The orchestrator appends to it, the server streams it to browsers over SSE and persists it to Postgres, the export writes it to JSON archives, and both the server and the client fold it into a `SessionView` with the same reducer.

The code is the authority. If this document disagrees with the code, the code is right and this document needs fixing.

| Concern                       | Source                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Schemas, enums, limits        | `packages/shared/src/events/protocol.ts`                                                                                    |
| Id and scope-tag formats      | `packages/shared/src/schema/ids.ts`                                                                                         |
| Plan and summary payloads     | `packages/shared/src/schema/synthesis.ts`                                                                                   |
| Council snapshot payload      | `packages/shared/src/schema/council.ts`                                                                                     |
| Reducer                       | `packages/shared/src/reducer/session-reducer.ts`                                                                            |
| View shape                    | `packages/shared/src/reducer/session-view.ts`                                                                               |
| Derived state (status, floor) | `packages/shared/src/reducer/selectors.ts`                                                                                  |
| Producer (who emits what)     | `apps/server/src/orchestrator/council-session.ts`, `apps/server/src/orchestrator/event-log.ts`                              |
| SSE transport                 | `apps/server/src/modules/sessions/sessions.controller.ts`, `apps/server/src/modules/sessions/sse.ts`                        |
| Persistence                   | `apps/server/src/persistence/event-persister.ts`, `apps/server/src/persistence/sessions-repository.ts`                      |
| Client stream and resync      | `apps/web/src/net/session-stream.ts`, `apps/web/src/state/use-session-connection.ts`                                        |
| Archive (JSON export)         | `packages/shared/src/archive/session-archive.ts`, `apps/server/src/modules/export/renderers/json.ts`                        |
| Replay                        | `apps/web/src/ui/replay/replay.ts`, `apps/web/src/routes/replay.tsx`, `apps/web/src/routes/sessions.$sessionId_.replay.tsx` |

## 1. Envelope

Every event has the same envelope:

```json
{
  "seq": 42,
  "sessionId": "9b2f5d0e-3c1a-4f7e-9a51-2d6c8e7f1b34",
  "ts": "2026-12-12T13:37:10.123Z",
  "type": "agent:token",
  "payload": { "councilAgentId": "security", "messageId": "msg-3", "delta": "Rotate " }
}
```

| Field       | Type           | Rules                                                                                    |
| ----------- | -------------- | ---------------------------------------------------------------------------------------- |
| `seq`       | integer        | `>= 1`. Per-session, starts at 1, increments by exactly 1. Doubles as the SSE `id`.      |
| `sessionId` | string         | 1 to 64 characters. The server uses a UUID.                                              |
| `ts`        | string         | ISO-8601 date-time (`z.iso.datetime()`, UTC with a `Z` suffix). Set by the server clock. |
| `type`      | string literal | One of the 27 types in section 2. This is the discriminator of `CouncilEventSchema`.     |
| `payload`   | object         | Shape depends on `type`.                                                                 |

### Sequence rules

- `SessionEventLog.append` (`apps/server/src/orchestrator/event-log.ts`) is the only place that creates events. It assigns `seq = log length + 1` and `ts = clock.now()`, validates the candidate with `CouncilEventSchema.parse`, folds it into the server's own view with `applyEvent`, stores it, and then notifies subscribers synchronously. Because of this, `seq` values in a server log are contiguous with no gaps and no duplicates, and `seq` equals the event's array index plus one. `since(afterSeq)` depends on that and is implemented as `events.slice(afterSeq)`.
- The first event of every session is `session:started` with `seq: 1`. The reducer refuses any other first event.
- `ts` is not used for ordering. Order is `seq`. Replay uses `ts` only to space events in time.
- Persistence keeps the same guarantee. `appendEvents` writes a batch only if the stored `last_seq` equals `first - 1` (`apps/server/src/persistence/sessions-repository.ts`), and `(session_id, seq)` is the primary key of `session_events`.

### Strictness

- The envelope and every payload are `z.strictObject`. Unknown keys are rejected, and so are unknown `type` values.
- A malformed event from the orchestrator is treated as a bug. `append` throws, the flow fails, and `track` turns the failure into a fatal `session:error`.
- Every consumer parses events at its boundary. The browser stream uses `CouncilEventSchema.parse`, stored rows are read back with `parseCouncilEvent`, and archives are checked with `SessionArchiveSchema`. As a result, a schema change can break old clients, stored sessions and old archives. Section 7 covers this.

### Shared field formats

| Name         | Schema             | Format                                                                                                                                         |
| ------------ | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| agent id     | `AgentIdSchema`    | Lowercase slug, 2 to 48 characters, `^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`                                                                          |
| sub-agent id | `SubAgentIdSchema` | Same slug rules                                                                                                                                |
| message id   | `MessageIdSchema`  | Opaque string, 1 to 64 characters. The orchestrator issues `msg-1`, `msg-2`, … from one per-session counter shared by user and agent messages. |
| scope tag    | `ScopeTagSchema`   | `domain.item`, at most 64 characters, `^[a-z][a-z0-9]*\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`                                                        |
| severity     | `SEVERITIES`       | `info`, `notable`, `critical`                                                                                                                  |

## 2. Event types

Order follows `CouncilEventSchema`, and `COUNCIL_EVENT_TYPES` is derived from that same order. "Emitted by" names the `CouncilSession` method in `apps/server/src/orchestrator/council-session.ts` that appends the event. "Reducer" describes what `applyEvent` does with it, after the common sequence handling in section 5.

Summary:

| #   | Type                    | Emitted by                                                          | Reducer effect (short)                                |
| --- | ----------------------- | ------------------------------------------------------------------- | ----------------------------------------------------- |
| 1   | `session:started`       | `runRound`                                                          | Creates the view                                      |
| 2   | `session:phase`         | `runRound` / `phase()`, `spotlight()`                               | `phase`                                               |
| 3   | `session:pacing`        | `runRound` (non-default initial pacing), `BeatGate` change callback | `pacing`                                              |
| 4   | `subagent:working`      | `runSubAgents`                                                      | Sub-agent `working`                                   |
| 5   | `subagent:completed`    | `runSubAgents`                                                      | Sub-agent `done`, `finding` transcript entry          |
| 6   | `agent:speaking_start`  | `presentTurn`                                                       | New streaming `agent` entry, `activeSpeaker`          |
| 7   | `agent:token`           | `presentTurn`                                                       | Appends `delta` to entry text                         |
| 8   | `agent:message`         | `presentTurn`                                                       | Final text, claims, tags, citations; stops streaming  |
| 9   | `agent:speaking_end`    | `presentTurn`                                                       | Stops streaming, clears `activeSpeaker`               |
| 10  | `agent:deferral`        | `presentTurn`                                                       | `deferral` transcript entry                           |
| 11  | `agent:scope_violation` | `presentTurn`                                                       | Appends to `violations` (audit only)                  |
| 12  | `agent:domain_ping`     | `raiseHands`                                                        | `pendingPing`, `ping` transcript entry                |
| 13  | `agent:ping_resolved`   | `invite`, `dismissPing`, `spotlight(null)`                          | Clears `pendingPing`                                  |
| 14  | `crossexam:challenge`   | `runCrossExamination`                                               | `challenge` transcript entry                          |
| 15  | `spotlight:changed`     | `spotlight`                                                         | `spotlightAgentId`                                    |
| 16  | `user:message`          | `sendUserMessage`                                                   | `user` transcript entry                               |
| 17  | `session:exchange`      | `sendUserMessage`, `invite`, `settleExchange`                       | `responding`                                          |
| 18  | `head:asked`            | `askHead`                                                           | User message in `head.chat`                           |
| 19  | `head:working`          | `askHead` (Head turn start and end)                                 | `head.working`                                        |
| 20  | `head:replied`          | `askHead` (end of the Head's turn)                                  | Head reply in `head.chat`, maybe `head.latestSummary` |
| 21  | `head:directed`         | `askHead` (the Head asks members)                                   | `head_directive` transcript entry                     |
| 22  | `head:acted`            | `askHead` (the Head acts on the floor)                              | `head_action` transcript entry                        |
| 23  | `source:added`          | `readLinks`, `registerFound` (web search results)                   | Appends to `sources`                                  |
| 24  | `plan:synthesized`      | `runLinking` (goal mode)                                            | `plan`                                                |
| 25  | `summary:synthesized`   | `runRound` (synthesis phase)                                        | `summary`                                             |
| 26  | `session:completed`     | `close`                                                             | `closed: 'completed'`                                 |
| 27  | `session:error`         | `reportRecoverable` (recoverable), `track` (fatal)                  | `lastError`, maybe `closed: 'error'`                  |

### 2.1 `session:started`

| Field                    | Type             | Limits                                                                                                                                                    |
| ------------------------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mode`                   | enum             | `problem`, `debate`, `goal`                                                                                                                               |
| `prompt`                 | string           | Trimmed, 1 to 4000 characters                                                                                                                             |
| `council`                | `CouncilConfig`  | Full snapshot of the council, validated by `CouncilConfigSchema`                                                                                          |
| `seed`                   | integer          | `>= 0`. The API caps it at 2147483647 (`MAX_SEED`).                                                                                                       |
| `provider.kind`          | enum             | `mock`, `openrouter`, `openai`, `anthropic`, `gemini`                                                                                                     |
| `provider.councilModel`  | string, optional | Omitted when unknown                                                                                                                                      |
| `provider.subAgentModel` | string, optional | Omitted when unknown                                                                                                                                      |
| `provider.headModel`     | string, optional | The Head of Council's model, when it differs from `councilModel`                                                                                          |
| `provider.webSearch`     | enum, optional   | `sub_agents` or `everyone`: who searches the web in this session. Omitted when nobody does (the council's setting is `off`, or the engine cannot search). |

- Emitted by: `runRound`, as the first action of `start()`. `SessionsService.create` calls `start()` right after it constructs the session. `session:started`, any initial `session:pacing` and `session:phase dispatch` are appended synchronously before the first `await`, so `POST /sessions` already returns a non-null view.
- Reducer: when the state is `null`, it builds the initial view. Every council agent gets an `AgentRuntime` whose sub-agents are all `idle` and whose `pendingPing` is `null`. Other initial values are `phase: 'dispatch'`, `pacing: { speed: 1, paused: false }`, an empty transcript and `responding: false`. `seqGap` is set to `{ expected: 1, received: seq }` when `seq !== 1`. A second `session:started` is ignored and recorded as an anomaly.

### 2.2 `session:phase`

| Field   | Type | Values                                                                                               |
| ------- | ---- | ---------------------------------------------------------------------------------------------------- |
| `phase` | enum | `dispatch`, `subagents`, `round`, `cross_exam`, `linking`, `synthesis`, `awaiting_user`, `spotlight` |

- Emitted by: `runRound`. `dispatch` is appended without waiting for a beat. Every later round phase goes through `phase()`, which waits for a beat first. `spotlight()` emits `spotlight` when an agent is selected and `awaiting_user` when the spotlight is cleared.
- Reducer: `phase = payload.phase`.
- Persistence: `statusAfter` maps `awaiting_user` and `spotlight` to the stored status `awaiting_user`, and any other phase to `running`.

### 2.3 `session:pacing`

| Field    | Type    | Limits                                        |
| -------- | ------- | --------------------------------------------- |
| `speed`  | number  | `MIN_SPEED` 0.25 to `MAX_SPEED` 4 (inclusive) |
| `paused` | boolean |                                               |

- Emitted by: the `BeatGate` `onChange` callback, once the session has started, whenever `setSpeed`, `pause` or `resume` actually changes something. A no-op change emits nothing, and neither does `step()`. If the session was created with non-default pacing, `runRound` also emits one `session:pacing` right after `session:started`.
- Reducer: `pacing = { speed, paused }`.

### 2.4 `subagent:working`

| Field            | Type         | Limits              |
| ---------------- | ------------ | ------------------- |
| `councilAgentId` | agent id     |                     |
| `subAgentId`     | sub-agent id |                     |
| `taskSummary`    | string       | 1 to 400 characters |

- Emitted by: `runSubAgents`, once for every sub-agent of every council agent in council config order. All of them are emitted together as soon as the `subagents` phase starts, before any engine work runs. The orchestrator sends `taskSummary` as `"<sub.name>: <sub.task>"`.
- Reducer: sets the sub-agent to `status: 'working'` and `taskSummary`, and resets `findingSummary` and `severity` to `null`. An unknown agent or sub-agent pair is recorded as an anomaly.

### 2.5 `subagent:completed`

| Field            | Type                  | Limits                                                                                                           |
| ---------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `councilAgentId` | agent id              |                                                                                                                  |
| `subAgentId`     | sub-agent id          |                                                                                                                  |
| `findingSummary` | string                | 1 to 800 characters                                                                                              |
| `severity`       | enum                  | `info`, `notable`, `critical`                                                                                    |
| `sourceIds`      | source id[], optional | 1 to 10. Pages the sub-agent found with a web search and based its finding on. Omitted when it searched nothing. |

- Emitted by: `runSubAgents`. Sub-agents run in parallel, up to `SUBAGENT_CONCURRENCY` at a time, but their results are presented through a serial queue. Each result waits for a beat, gets emitted, and is then followed by `subAgentDelayMs`. Events therefore arrive in completion order, which is not necessarily config order. If the engine fails for a sub-agent, the event is still emitted with `findingSummary: "No report: <error>"` and `severity: 'info'`, and that sub-agent can no longer be cited.
- Reducer: sets the sub-agent to `status: 'done'` with the finding, severity and `sourceIds` (empty when absent), and appends a `finding` transcript entry. An unknown pair is recorded as an anomaly and no entry is appended. A source id that no `source:added` has announced is recorded as an anomaly; the finding is still applied.

### 2.6 `agent:speaking_start`

| Field                   | Type                 | Limits                                                                                                                                                                                          |
| ----------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `councilAgentId`        | agent id             |                                                                                                                                                                                                 |
| `messageId`             | message id           | New id from the shared `msg-N` counter                                                                                                                                                          |
| `turnKind`              | enum                 | `position`, `challenge`, `defense`, `plan_contribution`, `spotlight_reply`, `invited`                                                                                                           |
| `isSpotlightDiscussion` | boolean              | `true` when the turn happens while an agent is spotlighted                                                                                                                                      |
| `inReplyToMessageId`    | message id, optional | Set for `challenge` (the target position), `defense` (the challenge) and invited ping replies (the triggering message). The key is omitted, not set to null, when there is nothing to reply to. |

- Emitted by: `presentTurn`, after a draft has passed the guardrail. A draft that failed produces no `speaking_start` and only a recoverable `session:error`.
- Reducer: appends an `agent` transcript entry with `text: ''`, `streaming: true`, empty claims, tags and citations, and `inReplyToMessageId` set to the value or `null`. It indexes the entry in `messageIndex` and sets `activeSpeaker = { agentId, messageId }`. Three cases are recorded as anomalies. An unknown agent or a duplicate `messageId` is rejected and the state is left unchanged. If another speaker is already active, the anomaly is recorded but the new turn is still applied.

### 2.7 `agent:token`

| Field            | Type       | Limits                                     |
| ---------------- | ---------- | ------------------------------------------ |
| `councilAgentId` | agent id   |                                            |
| `messageId`      | message id |                                            |
| `delta`          | string     | At least 1 character. There is no maximum. |

- Emitted by: `presentTurn`, one event per `speechChunks(spoken)` chunk. A chunk is a word plus its trailing whitespace, so joining every `delta` gives exactly the spoken text. Each token is preceded by `gate.delay(tokenDelayMs)`. The spoken text is the validated claims followed by the canonical deferral lines. If both are empty, the text is `"I have nothing to add within my scope."`.
- Reducer: appends `delta` to the text of the matching entry. A token for a finished entry, or for a message or agent that does not match, is recorded as an anomaly.

### 2.8 `agent:message`

| Field                  | Type                  | Limits                                                                                                                   |
| ---------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `councilAgentId`       | agent id              |                                                                                                                          |
| `messageId`            | message id            |                                                                                                                          |
| `text`                 | string                | No length limit. This is the full spoken text, including deferral lines.                                                 |
| `claims`               | `Claim[]`             | See below. The array may be empty.                                                                                       |
| `scopeTags`            | scope tag[]           | Must equal the distinct `claims[].scopeTag` values, in first-seen order                                                  |
| `citationsToSubAgents` | sub-agent id[]        | Must equal the distinct `claims[].citationsToSubAgents` values, in first-seen order                                      |
| `citationsToSources`   | source id[], optional | Must equal the distinct `claims[].citationsToSources` values, in first-seen order. Omitted when no claim cites a source. |

`Claim`: `{ text: string (trimmed, 1 to 1200), scopeTag: scope tag, citationsToSubAgents: sub-agent id[], citationsToSources?: source id[] (at least one when present) }`.

The summary fields are enforced by a `superRefine`, so a payload whose summary fields disagree with its claims fails to parse. Producers must build the payload with `buildAgentMessagePayload(agentId, messageId, claims, spokenText?)`.

- Emitted by: `presentTurn`, after the last token.
- Reducer: replaces `text` and sets `streaming: false`, `claims`, `scopeTags` and `citationsToSubAgents` on the entry. The entry must exist and belong to that agent, or the event is recorded as an anomaly. A message arriving for an entry that has already finished overwrites the entry without an anomaly.

### 2.9 `agent:speaking_end`

| Field            | Type       |
| ---------------- | ---------- |
| `councilAgentId` | agent id   |
| `messageId`      | message id |

- Emitted by: `presentTurn`, after `agent:message` and any `agent:deferral` events. `turnGapMs` follows it.
- Reducer: sets `streaming: false` if it is still true. Normally it is already false by this point. If `activeSpeaker` matches the event, it is cleared. A message or agent that does not match is recorded as an anomaly.

### 2.10 `agent:deferral`

| Field            | Type       | Limits                      |
| ---------------- | ---------- | --------------------------- |
| `councilAgentId` | agent id   | The agent deferring         |
| `messageId`      | message id | The turn it was spoken in   |
| `topic`          | string     | 1 to 240 characters         |
| `toAgentId`      | agent id   | The agent being deferred to |

- Emitted by: `presentTurn`, once for each deferral the guardrail kept, between `agent:message` and `agent:speaking_end`. The spoken line itself (`formatDeferralLine`) is already part of the tokens and the message `text`.
- Reducer: appends a `deferral` transcript entry. There is no validation.

### 2.11 `agent:scope_violation`

| Field            | Type       | Limits                                                                   |
| ---------------- | ---------- | ------------------------------------------------------------------------ |
| `councilAgentId` | agent id   |                                                                          |
| `messageId`      | message id | The turn being presented                                                 |
| `attemptedTag`   | string     | At most 64 characters. It is not a validated scope tag and may be empty. |
| `action`         | enum       | `repaired`, `dropped`                                                    |
| `detail`         | string     | 1 to 400 characters                                                      |

- Emitted by: `presentTurn`, right after `speaking_start` and before any tokens. Violations from earlier repair attempts come first, each with `action: 'repaired'` and `detail` prefixed with `"Retried after: "`. Violations from the final attempt follow with their own action.
- Reducer: appends to `violations`. This is audit data only: nothing appears in the transcript, and agent status is not affected.

### 2.12 `agent:domain_ping`

| Field                 | Type       | Limits                                |
| --------------------- | ---------- | ------------------------------------- |
| `councilAgentId`      | agent id   | The listener raising its hand         |
| `reasonInScope`       | string     | 1 to 400 characters                   |
| `scopeTag`            | scope tag  | A tag within the listener's own scope |
| `severity`            | enum       | `info`, `notable`, `critical`         |
| `triggeredByAgentId`  | agent id   | The speaker                           |
| `triggeringMessageId` | message id | The speaker's message                 |

- Emitted by: `raiseHands`, only after the spotlighted agent's reply inside `sendUserMessage`. Tier 1 is `detectDomainPings`, which matches keywords and skips the speaker, the other responders, and listeners whose hand is already raised. If the engine provides `confirmPings`, it reviews the candidates as tier 2. That review can drop or reword a ping but cannot add a listener. If the review fails, the tier-1 candidates are used and a recoverable `session:error` is emitted.
- Reducer: sets `agents[id].pendingPing = { ...payload minus councilAgentId, seq }`, which overwrites any existing ping, and appends a `ping` transcript entry. An unknown agent is recorded as an anomaly.

### 2.13 `agent:ping_resolved`

| Field            | Type     | Values                            |
| ---------------- | -------- | --------------------------------- |
| `councilAgentId` | agent id |                                   |
| `resolution`     | enum     | `invited`, `dismissed`, `expired` |

- Emitted by: `invite()` with `invited`, `dismissPing()` with `dismissed`, and `spotlight(null)` with `expired`, once for every agent that still has a pending ping.
- Reducer: sets `pendingPing` to `null`. The `ping` transcript entry is kept. If no ping is pending, nothing changes. An unknown agent is recorded as an anomaly.

### 2.14 `crossexam:challenge`

| Field             | Type       | Notes                                        |
| ----------------- | ---------- | -------------------------------------------- |
| `challengerId`    | agent id   |                                              |
| `targetAgentId`   | agent id   |                                              |
| `targetMessageId` | message id | The position being challenged                |
| `intersectingTag` | scope tag  | The target's tag that the challenger watches |

- Emitted by: `runCrossExamination`, in debate mode only. Candidates come only from `challengeCandidates`. There is at most one challenge per position message and per challenger, and at most `maxChallenges` (3) in total. A beat is awaited before each challenge.
- Reducer: appends a `challenge` transcript entry. There is no validation.

### 2.15 `spotlight:changed`

| Field            | Type             | Notes                       |
| ---------------- | ---------------- | --------------------------- |
| `councilAgentId` | agent id or null | `null` clears the spotlight |

- Emitted by: `spotlight(agentId)`. Nothing is emitted if the value does not change.
- Reducer: `spotlightAgentId = councilAgentId`. An unknown, non-null agent is recorded as an anomaly and the state is left unchanged.

### 2.16 `user:message`

| Field           | Type                          | Limits                                                            |
| --------------- | ----------------------------- | ----------------------------------------------------------------- |
| `messageId`     | message id                    | From the shared `msg-N` counter                                   |
| `text`          | string                        | Trimmed, 1 to 4000 characters                                     |
| `targetAgentId` | agent id or null              | The spotlighted agent when the message was sent, otherwise `null` |
| `mentions`      | array of agent ids or `"all"` | Resolved by `parseMentions`. Unknown handles are not included.    |

- Emitted by: `sendUserMessage`, synchronously inside the `POST /sessions/:id/messages` request, before the `202` is returned.
- Reducer: appends a `user` transcript entry and indexes it in `messageIndex`.

### 2.17 `session:exchange`

| Field   | Type | Values               |
| ------- | ---- | -------------------- |
| `state` | enum | `started`, `settled` |

This event brackets the council's answer to a user message or an invitation. It lets clients tell "between two replies" apart from "waiting for the user".

- `started` is emitted synchronously by `sendUserMessage`, right after `user:message`, and by `invite`, right after `agent:ping_resolved invited`. In both cases the command status becomes `busy`.
- `settled` is emitted by `settleExchange()` once every responder has finished, and only if the status is still `busy`. If the session was closed during the exchange, no `settled` is sent. `session:completed` follows instead and resets `responding`.
- Every `started` is followed by exactly one `settled`, unless the session closes or fails first. Exchanges never nest, because commands that start one are only accepted in `awaiting_user`.
- Reducer: `responding = state === 'started'`. `session:completed` and a fatal `session:error` also set `responding = false`.

### 2.18–2.22 Head of Council

The Head of Council is a session-level agent every council has (see `head` in [COUNCIL_CONFIG.md](COUNCIL_CONFIG.md)). It is not a council member: it never emits `agent:*` events. The user talks to it in a private chat; its directives to members and its floor actions are public transcript entries. Chat message ids come from the same `msg-N` counter as transcript messages.

| Event           | Fields                                                                                                                                                    |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `head:asked`    | `messageId`, `text` (trimmed, 1 to 4000)                                                                                                                  |
| `head:working`  | `working` (boolean)                                                                                                                                       |
| `head:replied`  | `messageId`, `replyTo` (a `head:asked` id), `text` (trimmed, 1 to 8000), `citations` (transcript message ids, at most 40), `kind` (`answer` or `summary`) |
| `head:directed` | `messageId`, `text` (trimmed, 1 to 4000), `targetAgentIds` (agent ids, at least one)                                                                      |
| `head:acted`    | `action` (`spotlight`, `end_spotlight`, `invite`, `dismiss`, `pause`, `resume`), `councilAgentId` (agent id or null), `note` (trimmed, 1 to 400)          |

- Sequence: `head:asked`, `head:working true`, then any number of `head:directed` (each followed by the members' ordinary turns inside a `session:exchange`) and `head:acted` (each followed by the event the action itself causes, such as `spotlight:changed` or `session:pacing`), then `head:replied` and `head:working false`.
- Reducer:
  - `head:asked` and `head:replied` append to `head.chat`, never to the transcript. A reused chat message id, or a reply to an unknown question, is an anomaly. A `summary` reply also becomes `head.latestSummary`, with the transcript length it covered.
  - `head:working` sets `head.working`. `session:completed` and a fatal `session:error` reset it.
  - `head:directed` appends a `head_directive` entry and indexes it in `messageIndex`; `head:acted` appends a `head_action` entry. Unknown agent ids are anomalies. The "agent" transcript filter includes directives addressed to that member and actions on it.
- Members hear `head:directed` (as the Head's name) in their awareness of the conversation; they never see the private chat.
- Archives that contain these events have `version: 2`; version 1 archives (from before the Head) still load.

### 2.23 `source:added`

A page the session read or found. Links the user sends (in the session prompt, a floor message or the Head of Council chat) are fetched by the server; web searches (see `web` in [COUNCIL_CONFIG.md](COUNCIL_CONFIG.md)) return pages found by a sub-agent or member. Each becomes a source the agents can cite.

| Field       | Type                                     | Limits                                                                                                               |
| ----------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `sourceId`  | source id                                | `src-N`, from a per-session counter                                                                                  |
| `url`       | string                                   | An http(s) URL, at most 2048 characters, without its fragment                                                        |
| `title`     | string                                   | Trimmed, at most 300 characters (may be empty when the page had none)                                                |
| `text`      | string                                   | The readable text the agents worked from, at most 20000 characters (`MAX_SOURCE_TEXT`); empty on failure             |
| `origin`    | enum                                     | `link` (the user sent it) or `search` (a web search found it)                                                        |
| `status`    | enum                                     | `read` or `failed`                                                                                                   |
| `error`     | string, optional                         | Trimmed, 1 to 300. Present exactly when `status` is `failed`: why, in words for the user                             |
| `messageId` | message id or null                       | For links: the `user:message` or `head:asked` the link came from; null for the session prompt and for search results |
| `foundBy`   | `{ councilAgentId, subAgentId }` or null | For search results: the member, and the sub-agent (or null when the member searched itself). Null for links          |

A `superRefine` enforces the pairings: search results name a finder and no message, links have no finder, and only failed reads carry an `error`.

- Emitted by: `readLinks` before the agents answer (the prompt's links before `session:phase subagents`; a message's links right after its `user:message` or `head:asked`), and by `registerFound` as soon as a sub-agent or member call returns search results (so during drafting, possibly before earlier turns are presented). A URL already in the session is not added again.
- Visibility: links are shared with the whole council and the Head. Search results belong to the member whose squad (or who) found them, and to the Head. A member can cite only sources it can see (`canSeeSource`); the guardrail strips any other citation and records a `repaired` scope violation.
- Reducer: appends to `sources` (no transcript entry). A reused `sourceId` or an unknown finder is an anomaly and the source is not added.
- Archives that contain this event have `version: 3`; versions 1 and 2 still load.

### 2.24 `plan:synthesized`

| Field  | Type            |
| ------ | --------------- |
| `plan` | `ExecutionPlan` |

`ExecutionPlan` (`packages/shared/src/schema/synthesis.ts`):

| Field          | Type                                    | Notes                                                           |
| -------------- | --------------------------------------- | --------------------------------------------------------------- |
| `goal`         | string, min 1                           | The session prompt                                              |
| `lanes`        | `{ ownerAgentId, steps: PlanStep[] }[]` | One lane per owner; owners are never mixed within a lane        |
| `order`        | step id[]                               | Topological order of the steps that are not in a cycle          |
| `criticalPath` | step id[]                               | The longest chain, counted in steps, through the acyclic part   |
| `issues`       | `{ kind, stepIds (min 1), message }[]`  | `kind` is one of `cycle`, `dangling_dependency`, `out_of_scope` |

`PlanStep`: `id` (slug, at most 48 characters, `<agent>-s<n>` or `a<i>-s<n>`), `ownerAgentId`, `title` (trimmed, 1 to 160), `scopeTag`, `acceptanceCriteria` (at least one item, each trimmed, 1 to 240), `dependsOn` (step ids), `citationsToSubAgents`.

- Emitted by: `runLinking`, in goal mode only, at the end of the `linking` phase. `buildExecutionPlan` produces the plan.
- Reducer: `plan = payload.plan`.

### 2.25 `summary:synthesized`

| Field     | Type             |
| --------- | ---------------- |
| `summary` | `CouncilSummary` |

`CouncilSummary`: `sections: { ownerAgentId, points: CitedPoint[] }[]` and `chair: CitedPoint[]`. `CitedPoint` is `{ text: trimmed 1 to 400, messageIds: message id[] (min 1) }`. Every point must cite at least one transcript message.

- Emitted by: `runRound`, in every mode, right after `session:phase synthesis`. `buildSummary` produces the summary.
- Reducer: `summary = payload.summary`.

### 2.26 `session:completed`

The payload is an empty strict object: `{}`.

- Emitted by: `close()`, which handles `POST /sessions/:id/close` and closing idle sessions. It is emitted only if the session had started and the view is not already closed, so a session that ended in a fatal error gets no `session:completed`.
- Reducer: sets `closed: 'completed'`, `activeSpeaker: null` and `responding: false`. If a message was still streaming, its entry stops streaming and gets `cutShort: true`; its text stays partial. The transcript and both text exports label it as cut short.
- Transport: terminal. The SSE stream sends `event: end` after it, and the persister stores status `closed`.

### 2.27 `session:error`

| Field         | Type    | Limits               |
| ------------- | ------- | -------------------- |
| `code`        | string  | 1 to 64 characters   |
| `message`     | string  | 1 to 1000 characters |
| `recoverable` | boolean |                      |

The orchestrator uses two codes:

| Code                 | `recoverable` | Source                | Meaning                                                                                                           |
| -------------------- | ------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `ENGINE_ERROR`       | `true`        | `reportRecoverable()` | One draft failed, a plan link step failed, or the hand-raise review failed. The flow continues.                   |
| `ORCHESTRATOR_ERROR` | `false`       | `track()`             | An unexpected exception in a flow. The status becomes `closed`. It is not emitted for aborts caused by `close()`. |

- Reducer: always sets `lastError = payload`. When `recoverable` is false, it also sets `closed: 'error'`, `activeSpeaker: null` and `responding: false`, and marks a still-streaming message `cutShort`, as `session:completed` does.
- Transport: a non-recoverable error is terminal (`event: end`, stored status `closed`). A recoverable one is not.

## 3. Typical sequences

The sequences below come from `CouncilSession`. `[beat]` marks a `BeatGate.beat()` wait: one step while paused, or immediate while running. `seq` numbers are omitted.

### 3.1 One speaking turn

Every turn has the same shape (`presentTurn`):

```
[beat]                                     speakTurn / speakInOrder
agent:speaking_start {turnKind, isSpotlightDiscussion, inReplyToMessageId?}
agent:scope_violation*                     earlier repair attempts ("repaired"), then final ones
agent:token+                               one per word, tokenDelayMs apart
agent:message                              claims + full spoken text
agent:deferral*                            one per kept deferral
agent:speaking_end
                                           turnGapMs pause
```

If drafting fails, the whole block is replaced by a single `session:error {code: 'ENGINE_ERROR', recoverable: true}`.

### 3.2 Problem mode

```
session:started {mode: 'problem', ...}
session:pacing                             only if created with non-default pacing
session:phase dispatch                     no beat
[beat] session:phase subagents
subagent:working × every sub-agent         config order, all at once
([beat] subagent:completed) × every sub-agent   completion order
[beat] session:phase round
turn(position) × every agent               council order; drafts run ahead in parallel
[beat] session:phase synthesis
summary:synthesized
[beat] session:phase awaiting_user         round over; command status awaiting_user
```

### 3.3 Debate mode

This is the same as problem mode, with cross-examination between the positions and synthesis:

```
... turn(position) × every agent
[beat] session:phase cross_exam
  repeated up to 3 times:
  [beat] crossexam:challenge {challengerId, targetAgentId, targetMessageId, intersectingTag}
  turn(challenge, inReplyTo = targetMessageId)
  turn(defense by target, inReplyTo = challenge messageId)   skipped if the challenge failed or had no claims
[beat] session:phase synthesis
summary:synthesized
[beat] session:phase awaiting_user
```

### 3.4 Goal mode

Goal mode has no positions. Plan contributions replace them, and a linking pass follows:

```
... subagent events
[beat] session:phase round
turn(plan_contribution) × every agent      each step is a claim: "<title>. Done when: <criteria>."
[beat] session:phase linking
  for each agent with steps: [beat], engine.linkPlanSteps (no event; ENGINE_ERROR on failure)
plan:synthesized
[beat] session:phase synthesis
summary:synthesized
[beat] session:phase awaiting_user
```

### 3.5 Spotlight

`POST /sessions/:id/spotlight {agentId}`, accepted in `awaiting_user`:

```
spotlight:changed {councilAgentId: 'security'}
session:phase spotlight
```

Clearing the spotlight with `{agentId: null}`:

```
spotlight:changed {councilAgentId: null}
agent:ping_resolved {resolution: 'expired'} × every raised hand
session:phase awaiting_user
```

Moving the spotlight straight from one agent to another emits `spotlight:changed` and `session:phase spotlight`. Raised hands do not expire in that case.

### 3.6 User message

`POST /sessions/:id/messages {text}`, accepted in `awaiting_user`. Responders are the spotlighted agent first, then the mentioned agents (`@all` means everyone), with duplicates removed. If there is no spotlight and nobody is mentioned, the whole council responds.

```
user:message {messageId, text, targetAgentId, mentions}      synchronous, before the 202
session:exchange {state: 'started'}                          synchronous
turn(spotlight_reply) by the spotlighted agent               isSpotlightDiscussion = true
agent:domain_ping*                                           raised hands from listeners
turn(invited) × each other responder                         isSpotlightDiscussion = (spotlight set)
session:exchange {state: 'settled'}                          floor open again
```

Without a spotlight, every responder's turn is `invited`, `isSpotlightDiscussion` is `false`, and no domain pings are raised.

### 3.7 Invite and dismiss

`POST /sessions/:id/invite {agentId}`, accepted in `awaiting_user`, needs a pending ping:

```
agent:ping_resolved {resolution: 'invited'}
session:exchange {state: 'started'}
turn(invited, inReplyTo = ping.triggeringMessageId)   skipped if the triggering message is gone
session:exchange {state: 'settled'}
```

`POST /sessions/:id/dismiss {agentId}` is accepted in `awaiting_user` and `busy` and emits one `agent:ping_resolved {resolution: 'dismissed'}`.

### 3.8 Pacing and close

- `POST /sessions/:id/pacing {speed?, paused?, step?}` emits `session:pacing` when speed or paused changes. `step` emits nothing by itself: it releases the next beat, and the events of that beat follow.
- `POST /sessions/:id/close` aborts in-flight engine calls, waits for the running flow to stop, and emits `session:completed`. A turn interrupted mid-stream may leave an `agent:speaking_start` with no `agent:message` or `agent:speaking_end`. In that case the reducer clears `activeSpeaker` on `session:completed` and marks the entry `cutShort` with its partial text.

## 4. SSE transport

### Endpoint

`GET /sessions/:id/stream` (`SessionsController.stream`).

| Input           | Meaning                                                                                            |
| --------------- | -------------------------------------------------------------------------------------------------- |
| `Last-Event-ID` | Last `seq` the client already has. When the header is present, it takes precedence over `?after=`. |
| `?after=<n>`    | The same, for the first connection, since `EventSource` cannot set headers.                        |
| neither         | Replay from the start (`afterSeq = 0`).                                                            |

Both values must match `^\d+$`. Anything else is rejected with `422 VALIDATION_FAILED` before the stream opens. An unknown session returns `404 SESSION_NOT_FOUND`.

Response headers: `content-type: text/event-stream; charset=utf-8`, `cache-control: no-cache, no-transform`, `connection: keep-alive`, `x-accel-buffering: no`, plus any CORS headers already set on the reply. The handler hijacks the Fastify reply and writes to the raw Node response.

### Frames

```
retry: 2000                       first frame: reconnect delay for EventSource

id: 17                            one frame per event (formatEventFrame)
data: {"seq":17,"sessionId":"...","ts":"...","type":"agent:token","payload":{...}}

: keep-alive                      heartbeat comment, every 15 s (HEARTBEAT_MS)

event: end                        final frame (END_FRAME); the connection then closes
data: {}
```

- Event frames carry no `event:` field, so they arrive at `EventSource.onmessage`. `data` is the complete event JSON on a single line, envelope included.
- `id` is the `seq`, so the browser sends it back as `Last-Event-ID` when it reconnects.

### Replay and tailing

1. `openEventSource(id, afterSeq)` chooses where events come from. For a session in memory, it uses `session.events(afterSeq)` plus a live subscription, and `live` is `status !== 'closed'`. For a session that only exists in the database, it reads the stored rows with `seq > afterSeq`, parses each one with `parseCouncilEvent`, and `live` is `false`.
2. For a live session, the handler subscribes before it replays. Events that arrive during the replay are buffered and sent afterwards. `send` drops any event with `seq <= lastSent`, so the hand-over from replay to live tail has no gaps and no duplicates.
3. The stream ends with `event: end` in three cases. The first is a terminal event: `session:completed`, or a `session:error` with `recoverable: false`. The second is a source that is not live, either a stored session or a closed session still in memory, in which case the end frame follows the replay. The third is server shutdown, because `beforeApplicationShutdown` finishes every tracked stream so the HTTP server can close.
4. When the client disconnects, the heartbeat is cleared, the handler unsubscribes, and the stream is untracked.

### Backpressure

`SseConnection` (`apps/server/src/modules/sessions/sse.ts`) writes frames through an in-memory queue. When `res.write` returns `false`, it stops writing until `drain`, and queued frames are then written in order. On `close`, the queue is dropped. `end()` flushes whatever is still queued in the final `res.end`. The queue is capped at `DEFAULT_MAX_QUEUED_BYTES` (32 MiB). One full 64-member round is about 1 MB of frames and each `@all` exchange adds about 0.7 MB, so only a very long session replayed from `seq` 0 could reach it; the web client never does that (it loads a snapshot, then streams with `?after=`). A client that falls further behind has its socket destroyed without an `end` frame, so the browser's `EventSource` reconnects and resumes from `Last-Event-ID`. `backlog` and `backlogBytes` expose the queue for tests.

### Client

`openSessionStream` (`apps/web/src/net/session-stream.ts`):

- Opens `new EventSource('/sessions/:id/stream?after=<lastSeq>')`. Reconnects after that use the browser's built-in `Last-Event-ID` behaviour, with the 2 s `retry` delay.
- Parses every `data` with `CouncilEventSchema.parse(JSON.parse(...))`. If an event fails to parse, the client reports the status `error` ("The server sent an event this client does not understand. Reload the page.") and closes the stream for good. Section 7 explains why this matters for compatibility.
- Buffers parsed events and passes them on in batches, one batch per animation frame (`requestAnimationFrame`, or a 16 ms timer as a fallback), so a flood of tokens causes one render per frame.
- On `end`, it flushes the buffer, sets status `ended` and closes.
- On `onerror`, it sets status `reconnecting` while the browser retries, or `error` if the `EventSource` reports `CLOSED`.

`useSessionConnection` (`apps/web/src/state/use-session-connection.ts`) connects from `view.lastSeq` and applies each batch with `applyEvent`. Events for a different `sessionId` are skipped, which covers late events from a previous session. After each batch it checks `view.seqGap`. If a gap is set, it resyncs: it closes the stream, sets status `reconnecting`, fetches `GET /sessions/:id`, replaces the view with `hydrate()` while keeping the selected agent and transcript tab, and reconnects from the new `lastSeq`.

## 5. Reducer guarantees

`applyEvent(state, event)` and `reduceEvents(events)` (`packages/shared/src/reducer/session-reducer.ts`) are pure and immutable. The server uses them in three places: the orchestrator's own view, `GET /sessions/:id` for stored sessions, and exports. The client uses them for the live UI and for replay.

| Guarantee                 | Behaviour                                                                                                                                                                                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First event               | It must be `session:started`. Any other first event throws `SessionReducerError`. `reduceEvents([])` returns `null`.                                                                                                                                                                                                                              |
| Session isolation         | An event whose `sessionId` differs from the view's throws `SessionReducerError`. The web store filters these out before calling the reducer.                                                                                                                                                                                                      |
| Idempotent replay         | An event with `seq <= lastSeq` returns the same state object. Re-applying a reconnect's overlap has no effect.                                                                                                                                                                                                                                    |
| Gap detection             | Every accepted event sets `lastSeq = seq`. If `seq !== lastSeq + 1`, the event is still applied, and the first such gap is stored in `seqGap = { expected, received }`. Only the first gap is kept: `seqGap` is never overwritten or cleared. The client recovers by replacing the whole view (section 4).                                        |
| Anomalies, not exceptions | Inconsistent producer input becomes an `{ seq, message }` anomaly and the reducer does not throw. Examples are unknown agents or sub-agents, a duplicate `messageId`, a token for a finished or unknown message, overlapping speakers, and a duplicate `session:started`. `anomalies` holds at most 50 entries, and the oldest are dropped first. |
| Transcript                | Kinds are `user`, `agent`, `finding`, `deferral`, `challenge` and `ping`, in `seq` order. `messageIndex` maps every `user` and `agent` message id to its position in the transcript.                                                                                                                                                              |
| Derived status            | Agent HUD status is never stored. `selectAgentStatus` computes it with this precedence: `speaking` (the agent is `activeSpeaker`), then `flagged` (`pendingPing` is set), then `consulting` (a sub-agent is `working`), then `listening` (someone else is the active speaker or is spotlighted), then `idle`.                                     |
| Floor                     | `selectFloorOpen` is true when `closed === null`, `!responding`, `activeSpeaker === null` and the phase is `awaiting_user` or `spotlight`. This mirrors the server's `awaiting_user` command status.                                                                                                                                              |
| Liveness                  | `selectIsLive` is true when `closed === null`.                                                                                                                                                                                                                                                                                                    |

`SessionEventLog` runs the same reducer before it hands an event to anyone else. The orchestrator therefore makes its decisions (pending pings, spotlight, the message index) from the same state the UI shows.

## 6. Session archive (JSON export), format v3

`GET /sessions/:id/export?format=json` returns the archive. `json` is also the default format. The response is `application/json; charset=utf-8`, sent as an attachment named `<council-slug>-<mode>-<YYYY-MM-DD>-<id first 8>.json`. The body is JSON pretty-printed with 2 spaces and ends with a newline (`renderJsonExport`). Events come from memory for a live session and from the database otherwise. A session with no events returns `409 SESSION_EMPTY`.

```json
{
  "format": "aether-council-session",
  "version": 3,
  "exportedAt": "2026-12-12T14:00:00.000Z",
  "session": {
    "id": "9b2f5d0e-...",
    "mode": "debate",
    "prompt": "Should we move auth to a managed provider?",
    "seed": 1234,
    "startedAt": "2026-12-12T13:37:00.000Z",
    "status": "closed",
    "provider": { "kind": "mock" },
    "councilId": "strategy-council",
    "councilName": "Strategy Council"
  },
  "events": [{ "seq": 1, "type": "session:started", "...": "..." }]
}
```

| Field                               | Type / rule                                                                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`                            | Literal `"aether-council-session"` (`SESSION_ARCHIVE_FORMAT`)                                                                                                       |
| `version`                           | `3` (`SESSION_ARCHIVE_VERSION`) when written; `1`, `2` and `3` are read. 2 added the Head of Council's events, 3 added `source:added`.                              |
| `exportedAt`                        | ISO date-time, taken from the injected clock                                                                                                                        |
| `session.id`                        | Session id, 1 to 64 characters                                                                                                                                      |
| `session.mode`                      | `problem`, `debate` or `goal`                                                                                                                                       |
| `session.prompt`                    | String, min 1                                                                                                                                                       |
| `session.seed`                      | Integer `>= 0`                                                                                                                                                      |
| `session.startedAt`                 | ISO date-time: the `ts` of `session:started`                                                                                                                        |
| `session.status`                    | Non-empty string. It is a live status (`idle`, `running`, `awaiting_user`, `busy`, `closed`) or a stored one (`running`, `awaiting_user`, `closed`, `interrupted`). |
| `session.provider`                  | `{ kind, councilModel?, subAgentModel? }`. Optional keys are omitted when they have no value.                                                                       |
| `session.councilId` / `councilName` | Non-empty strings                                                                                                                                                   |
| `events`                            | `CouncilEvent[]` with at least one entry, in `seq` order. This is the complete log.                                                                                 |

`SessionArchiveSchema` (`packages/shared/src/archive/session-archive.ts`) is strict at every level and applies these rules:

1. Every event must parse as a `CouncilEvent`, using the full protocol schema from section 2.
2. `events[0].type` must be `session:started`.
3. Every `event.sessionId` must equal `session.id`.
4. `seq` must be exactly 1, 2, 3, … with no gaps, as the server stores it. A decrease reports `seq N is not greater than M`; a gap reports `seq N skips M; events are missing`.
5. The header must agree with the first event: `session.mode`, `prompt`, `seed`, `councilId`, `councilName` and `startedAt` are compared with the `session:started` payload and timestamp. A mismatch means the file was edited and is reported on that header field.

`parseSessionArchive(text)` wraps `JSON.parse` and the schema. It throws an `Error` whose message is `Invalid session archive: <path>: <message>; ...`, listing the first five issues followed by `(+N more)`. A JSON syntax error gives `Invalid session archive: not valid JSON (...)` instead.

### Replay

- `/replay` (`apps/web/src/routes/replay.tsx`) reads a local file in the browser with `parseSessionArchive`. Nothing is uploaded, and it works for sessions the current server has never seen.
- `/sessions/:id/replay` (`apps/web/src/routes/sessions.$sessionId_.replay.tsx`) loads `GET /sessions/:id/export?format=json` with `fetchSessionArchive` and validates it with `SessionArchiveSchema.parse`.
- Both pass `archive.events` to `ReplayWorkspace` and `useReplay`. `ReplayCursor` folds events with `applyEvent` and saves a checkpoint view every 200 events, so seeking backwards restarts from the nearest checkpoint. `buildTimeline` spaces events using the real `ts` gaps, each clamped to between 1 ms and 1500 ms. Stepping moves from beat to beat, where every event type except `agent:token` counts as a beat. Scrubber markers come from the `session:phase` events.

The Markdown and HTML exports are reports and cannot be loaded back. They render the reduced view, not the event log.

## 7. Versioning and compatibility

### What breaks what

All protocol and archive schemas are strict, and they are applied everywhere events cross a boundary. Before changing them, consider these effects:

- **Old clients and new servers.** A browser with an older bundle rejects any event with an unknown `type` or an unknown payload key, and stops streaming with a "Reload the page" error. Adding a new event type or field is therefore a breaking change for clients that are already open. Release the server and web app together.
- **Stored sessions.** `eventsSince` re-parses every stored row with `parseCouncilEvent`. Removing or renaming a field, removing an event type, or tightening a limit (a length, an enum, a regex) makes old sessions fail on detail, stream, export and replay. Adding an optional field or a new type is safe for stored data.
- **Archives.** Archive files outside the system are covered by the same rules. Old archives stay readable after additive changes. New archives that contain new types or fields cannot be read by older builds.
- **`SESSION_ARCHIVE_VERSION`.** Keep it at `1` for additive protocol changes. Increase it, and add a migration path in `parseSessionArchive`, for any change that invalidates existing archives or changes the meaning of the archive envelope.

Rules of thumb: only add, never repurpose. Make new payload fields optional when they may be missing from older logs. Never loosen the meaning of an existing field.

### Adding an event type

This checklist follows how `session:exchange` was added in commit `020ea03`:

1. **Schema**, in `packages/shared/src/events/protocol.ts`. Define `XxxEvent = event('domain:name', z.strictObject({...}))` with explicit limits, and add it to the `CouncilEventSchema` discriminated union in protocol order. `COUNCIL_EVENT_TYPES`, `CouncilEventType`, `EventOfType` and `EventPayload` are all derived from the union, so they need no edits.
2. **Protocol tests**, in `packages/shared/src/events/protocol.test.ts`. Add the type to the expected list in "defines exactly the documented event types", and add a valid sample to `sampleEvents()`. The round-trip test checks that every type has a sample.
3. **View**, in `packages/shared/src/reducer/session-view.ts`. Add any new state field, or a new `TranscriptEntry` kind, and give it an initial value in `initialView`.
4. **Reducer**, in `packages/shared/src/reducer/session-reducer.ts`. Add a `case` to `reduce()`. The switch has no `default`, and `reduce` is declared to return `SessionView`, so `tsc` fails until the new type is handled. Validate references and record problems with `anomaly()` instead of throwing. Decide whether `session:completed` or `session:error` should reset the new state, as they do for `responding`.
5. **Reducer tests**, in `packages/shared/src/reducer/session-reducer.test.ts`. Cover the new state, idempotence and any anomalies.
6. **Selectors**, in `packages/shared/src/reducer/selectors.ts`. Update them if the new state affects derived status, floor state or transcript filters. A new transcript kind also needs a branch in `involvesAgent`, which is exhaustive in the same way as the reducer.
7. **Producer**, in `apps/server/src/orchestrator/council-session.ts`. Emit the event through `this.log.append(...)`, which is the only way to create an event. Cover the ordering in `council-session.test.ts`.
8. **Lifecycle hooks**. These apply only if the new event is terminal or changes lifecycle status: `isTerminal` in `apps/server/src/modules/sessions/sessions.controller.ts` and `statusAfter` in `apps/server/src/persistence/event-persister.ts`.
9. **Exports**. This applies only if the event adds a transcript kind or view state that reports should show. `apps/server/src/modules/export/renderers/markdown.ts` and `html.ts` switch over transcript entry kinds, not event types. The JSON archive needs no change because it carries the raw log. Update `renderers.test.ts`.
10. **Web**. Update the UI that reads the new view state, such as the transcript entry renderer and the HUD. Check whether replay should treat the event as a beat (`isBeat` in `apps/web/src/ui/replay/replay.ts`). Add unit tests and, for user-visible flows, an E2E spec under `e2e/tests/`.
11. **Docs**. Update this file, the summary table in `docs/PLAN.md` §3 and, if a command or endpoint changes, the HTTP API section of `README.md`.

Run `pnpm test` and the type-check from the repository root. The shared package's exhaustive switches surface any consumer that was missed.
