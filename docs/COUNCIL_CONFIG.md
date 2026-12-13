# Council configuration reference

A council is a JSON document that names a set of members, gives each one a lane, and states how the lanes relate to each other. This page is the reference for writing one by hand or in the in-app editor.

The single source of truth is the zod schema in `packages/shared/src/schema/council.ts` and `packages/shared/src/schema/ids.ts`. The web editor, the HTTP API and the session engine all validate with the same `parseCouncilConfig` function, so a council that passes in one place passes everywhere.

## Contents

1. [Concepts](#1-concepts)
2. [Field reference](#2-field-reference)
3. [Validation rules](#3-validation-rules)
4. [How the config drives a session](#4-how-the-config-drives-a-session)
5. [Worked example](#5-worked-example)
6. [Using a council: editor and HTTP API](#6-using-a-council-editor-and-http-api)
7. [Authoring checklist](#7-authoring-checklist)

---

## 1. Concepts

**Council.** A named group of 2 to 64 members (`MIN_AGENTS` = 2, `MAX_AGENTS` = 64). The user brings a problem, a debate motion or a goal, and each member answers only from its own lane.

**Member (council agent).** One entry in `agents`. A member has an identity (id, name, role title, colour, avatar), a lane (`scope`), a list of other members' tags it watches (`watches`), and 2 to 4 private sub-agents. Members speak in the transcript; sub-agents never do.

**Lane (scope).** What a member is allowed to reason about. A lane has a one-sentence `summary` and a list of in-scope items. Each in-scope item has:

- a **tag** such as `sec.access`. Every claim a member makes must carry one of its own tags. Each tag has exactly one owner in the whole council.
- a human **label** such as "Authentication & access", used in prompts, ping reasons and the UI.
- **signal keywords** such as `login`, `sso`, `mfa`. Signals are how the system notices, without an LLM, that some text touches a lane. They drive deferral routing, hand-raises and the mock engine.

**Out-of-scope rules and deferrals.** An out-of-scope rule names a topic the member must not analyse and the member it defers to instead (`{ "topic": "Cost of security tooling", "deferTo": "economics" }`). When a member hits such a topic it emits a deferral, which the transcript renders as the canonical line _"Outside my scope — deferring to Economics & Unit Cost on cost of security tooling."_ Rules are optional: a member with no rules still defers, and the target is then found from the other members' signals.

**Watched tags.** Tags owned by other members whose claims affect this member's lane. Watching is the only thing that lets a member cross-examine another member's claim, and it is the strongest trigger for raising a hand. A member cannot watch its own tags. Example: Execution watches `sec.controls`, so it can push back on the schedule impact of an MFA requirement, but it cannot judge whether MFA is adequate.

**Sub-agents.** Each member has 2 to 4 private specialists (`MIN_SUB_AGENTS` = 2, `MAX_SUB_AGENTS` = 4). At the start of a session every sub-agent receives only the user's prompt and its own task, reports one finding with a severity to its parent, and its parent may cite it. A sub-agent's `scopeTags` must be a non-empty subset of its parent's in-scope tags.

**Cross-examination eligibility (intersections).** Member B may challenge claim _c_ by member A only when A owns `c.scopeTag` and B lists `c.scopeTag` in `watches`. The set of these watcher → owner → tag relations is the council's intersection matrix (`intersectionMatrix` in `packages/shared/src/governance/intersections.ts`). If nobody watches anything, nobody can cross-examine.

---

## 2. Field reference

Every object is **strict**: an unknown key is an error (`Unrecognized key: "emoji"`). There are no defaults; every field below is required unless marked optional. Text fields are trimmed before their length is checked, so `"  Padded  "` is stored as `"Padded"` and a string of spaces counts as empty.

### 2.1 Identifier formats

| Kind      | Used for                                                 | Pattern                                           | Length                |
| --------- | -------------------------------------------------------- | ------------------------------------------------- | --------------------- |
| Slug      | council `id`, agent `id`, sub-agent `id`, `deferTo`      | `^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`                 | 2 to 48 characters    |
| Scope tag | `scope.in[].tag`, `watches[]`, `subAgents[].scopeTags[]` | `^[a-z][a-z0-9]*\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*$` | at most 64 characters |

A slug is lowercase, starts with a letter, and uses single hyphens between parts: `security-risk`, `threat-modeler`, `m2`. A scope tag is `<domain>.<item>`: one lowercase alphanumeric domain that starts with a letter, a single dot, then a slug-style item. `sec.access`, `econ.resource-budget` and `swarch.data-model` are valid; `sec`, `Sec.access`, `sec.data.privacy`, `sec.data_privacy` and `sec.-x` are not. The domain is a naming convention only; nothing requires one member's tags to share a domain.

Ids and tags are not trimmed or lowercased for you. `"Launch_Review"` fails with `Council id must be a lowercase slug like "security-risk"`.

### 2.2 Council (root object)

| Field           | Type                           | Required | Rules                                                                                                        |
| --------------- | ------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------ |
| `schemaVersion` | number                         | yes      | Must be exactly `1` (`COUNCIL_SCHEMA_VERSION`).                                                              |
| `id`            | slug                           | yes      | Unique among saved councils. Cannot change once saved.                                                       |
| `name`          | string                         | yes      | 1 to 80 characters after trimming.                                                                           |
| `description`   | string                         | yes      | 1 to 400 characters. Sent to every member's LLM system prompt, so describe what the council reviews.         |
| `models`        | object                         | optional | `{ member?, subAgent? }`, strict: default [model ids](#29-models) for this council's members and sub-agents. |
| `head`          | object                         | optional | The [Head of Council](#210-head-of-council): `{ name?, instructions?, model? }`, strict.                     |
| `web`           | object                         | optional | [Web search](#211-web-search): `{ search? }`, strict. Absent means nobody searches.                          |
| `agents`        | array of [members](#23-member) | yes      | 2 to 64 entries. Array order is the council order (see [§4](#4-how-the-config-drives-a-session)).            |

### 2.3 Member

| Field           | Type                                                 | Required | Rules                                                                                                                                                      |
| --------------- | ---------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | slug                                                 | yes      | Unique among members. Must not be `all` (reserved for `@all`). Must not equal any sub-agent id.                                                            |
| `name`          | string                                               | yes      | 1 to 60 characters. Shown everywhere and used as an `@mention` handle.                                                                                     |
| `roleTitle`     | string                                               | yes      | 1 to 80 characters. Also an `@mention` handle.                                                                                                             |
| `color`         | string                                               | yes      | 6-digit hex with `#`, e.g. `"#3f4bb8"` (`^#[0-9a-fA-F]{6}$`). Short form `#fff` and names like `orange` fail.                                              |
| `avatar`        | object                                               | yes      | `{ "shape": <shape> }`, strict.                                                                                                                            |
| `avatar.shape`  | enum                                                 | yes      | One of `obelisk`, `orb`, `prism`, `helix`, `crown`, `shard`, `ring`, `lattice`. Not required to be unique, but distinct shapes read better in the 3D hall. |
| `voice`         | object                                               | optional | [Voice profile](#24-voice-profile).                                                                                                                        |
| `scope`         | object                                               | yes      | `{ summary, in, out }`, strict.                                                                                                                            |
| `scope.summary` | string                                               | yes      | 1 to 280 characters. One sentence describing the lane; shown to the member and to every other member in LLM prompts.                                       |
| `scope.in`      | array of [scope items](#25-scope-item)               | yes      | At least 1 entry. No upper limit.                                                                                                                          |
| `scope.out`     | array of [out-of-scope rules](#26-out-of-scope-rule) | yes      | May be empty (`[]`).                                                                                                                                       |
| `watches`       | array of scope tags                                  | yes      | May be empty. Each tag must be owned by another member and listed once.                                                                                    |
| `subAgents`     | array of [sub-agents](#27-sub-agent)                 | yes      | 2 to 4 entries.                                                                                                                                            |
| `model`         | model id                                             | optional | This member's model; see [§2.9](#29-models).                                                                                                               |

### 2.4 Voice profile

Optional, strict. Intended for Web Speech API playback. No runtime code reads it yet, and the form editor does not show it; it is kept on save and editable in the JSON view.

| Field       | Type   | Required | Rules                                                                                     |
| ----------- | ------ | -------- | ----------------------------------------------------------------------------------------- |
| `rate`      | number | yes      | 0.5 to 2 (1 = normal speed).                                                              |
| `pitch`     | number | yes      | 0 to 2 (1 = normal pitch).                                                                |
| `voiceHint` | string | optional | At most 60 characters. Case-insensitive substring to match against available voice names. |

### 2.5 Scope item

| Field     | Type             | Required | Rules                                                                                                                                                                                                     |
| --------- | ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tag`     | scope tag        | yes      | Unique across the whole council (one owner per tag).                                                                                                                                                      |
| `label`   | string           | yes      | 1 to 80 characters.                                                                                                                                                                                       |
| `signals` | array of strings | yes      | 1 to 24 keywords. Each is trimmed and lowercased, then must be 2 to 40 characters. Multi-word phrases (`"launch date"`) and hyphens (`"sign-off"`) are fine. Duplicates are not rejected but add nothing. |

### 2.6 Out-of-scope rule

| Field     | Type   | Required | Rules                                                                                                                                |
| --------- | ------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `topic`   | string | yes      | 1 to 120 characters. Write it as a noun phrase; its words are matched against deferral topics (see [§4.2](#42-deferral-resolution)). |
| `deferTo` | slug   | yes      | The id of another member in this council.                                                                                            |

### 2.7 Sub-agent

| Field       | Type                | Required | Rules                                                                                                                     |
| ----------- | ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `id`        | slug                | yes      | Unique across all sub-agents and all members of the council.                                                              |
| `name`      | string              | yes      | 1 to 60 characters.                                                                                                       |
| `task`      | string              | yes      | 1 to 240 characters. The sub-agent's whole brief: it sees only this and the user's prompt.                                |
| `kind`      | enum                | yes      | One of `check`, `simulation`, `draft`, `estimate`. Picks the mock engine's phrasing templates; LLM mode relies on `task`. |
| `scopeTags` | array of scope tags | yes      | At least 1. Every tag must be one of the parent's `scope.in` tags.                                                        |
| `model`     | model id            | optional | This sub-agent's model; see [§2.9](#29-models).                                                                           |

### 2.9 Models

A model id names a model the way the provider does, for example OpenRouter's `anthropic/claude-haiku-5.5` or `meta-llama/llama-4-maverick:free`: at most 128 characters of letters, digits and `. _ : ~ / -`. Only the shape is validated; a model the provider does not serve fails when a session calls it. `GET /api/models` lists the OpenRouter models that can run a council.

Every model field is optional, and an unset one inherits. Most specific first:

- **Members:** `agents[].model` → `models.member` → the user's default member model (Settings) → the server default.
- **Sub-agents:** `agents[].subAgents[].model` → `models.subAgent` → the user's default sub-agent model → the server default. The council-wide hand-raise review uses `models.subAgent` and then the same chain.

The server default is `COUNCIL_MODEL` / `SUBAGENT_MODEL` when the server runs on OpenRouter, else `google/gemini-3.8-flash` / `anthropic/claude-haiku-5.5`. On the demo engine, models are ignored.

### 2.10 Head of Council

Every council has a Head of Council: a session-level agent that is not a member. It has no lane, no seat and does not count toward the 64-member limit. In a session the user talks to it in a private chat; it answers questions about the session, summarises it with citations, puts questions to members and runs the floor (1-on-1s, raised hands, pause and resume) when asked. The `head` object only adjusts it; leave it out for the defaults.

| Field          | Type     | Required | Rules                                                                                                            |
| -------------- | -------- | -------- | ---------------------------------------------------------------------------------------------------------------- |
| `name`         | string   | optional | 1 to 60 characters after trimming. Defaults to "Head of Council" (`DEFAULT_HEAD_NAME`).                          |
| `instructions` | string   | optional | 1 to 2000 characters. Extra guidance for how it runs this council, for example "push for a decision".            |
| `model`        | model id | optional | Its model. Unset inherits like a member: `models.member` → the user's default member model → the server default. |

### 2.11 Web search

Members and sub-agents can look things up on the web during a session. Each search costs money on the user's OpenRouter key (Exa bills $4 per 1,000 results and a search fetches 4, so about $0.016 per search, plus the prompt tokens of the pages; a council with 18 sub-agents spends about $0.30 a session on their searches), so it is off unless the council turns it on.

| Field    | Type | Required | Rules                                                                                                                                                              |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `search` | enum | optional | `off` (default), `sub_agents` (each sub-agent searches once for its task) or `everyone` (sub-agents, plus members when they state a position or answer a question) |

- Search runs only where the session's engine can search: OpenRouter, on the user's own key or the operator's. On the demo engine and on direct OpenAI, Anthropic or Gemini providers the session runs without it and says so. `session:started.provider.webSearch` records what actually applied.
- Pages found become sources (`source:added`) the finder's member can cite; see [EVENT_PROTOCOL.md §2.23](EVENT_PROTOCOL.md#223-sourceadded).
- Links the user sends are read in every signed-in session whatever this setting says; it only governs searching.

### 2.8 Normalisation on parse

`parseCouncilConfig` returns the normalised config, and that is what the API stores:

- every text field (`name`, `description`, `roleTitle`, `label`, `summary`, `topic`, `task`, sub-agent `name`) is trimmed;
- every signal is trimmed and lowercased (`"  Launch Date "` becomes `"launch date"`).

The form editor additionally drops blank entries from a signal list before validating, because signals are typed as comma-separated text there.

---

## 3. Validation rules

Errors come back as a list of `{ path, message }`. `path` is a dotted path into the config, such as `agents.2.subAgents.0.scopeTags.1`, or an empty string for the root. The editor uses the path to highlight the field and jump to it.

Field-level errors and the cross-field (refinement) errors below are reported together where possible, so one mistake can produce several issues. Renaming a member's id by hand, for example, also breaks every `deferTo` that pointed at the old id.

### 3.1 Field-level errors

These come from the field definitions. Custom messages:

| Rule                   | Message                                                                                                                                                                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Slug shorter than 2    | `Council id must be at least 2 characters` (also `Agent id …`, `Sub-agent id …`)                                                                                                                                                                                        |
| Slug longer than 48    | `Agent id must be at most 48 characters`                                                                                                                                                                                                                                |
| Slug pattern           | `Sub-agent id must be a lowercase slug like "security-risk"`                                                                                                                                                                                                            |
| Tag longer than 64     | `Scope tag must be at most 64 characters`                                                                                                                                                                                                                               |
| Tag pattern            | `Scope tag must look like "domain.item", e.g. "sec.access"`                                                                                                                                                                                                             |
| Empty text             | `Council name is required`, `Agent name is required`, `Role title is required`, `Scope summary is required`, `Scope label is required`, `Out-of-scope topic is required`, `Sub-agent name is required`, `Sub-agent task is required`, `Council description is required` |
| Text too long          | `Council name must be at most 80 characters` (same pattern for each text field and its limit)                                                                                                                                                                           |
| Colour                 | `Color must be a 6-digit hex value like "#3f4bb8"`                                                                                                                                                                                                                      |
| Too few members        | `A council needs at least 2 agents`                                                                                                                                                                                                                                     |
| Too many members       | `A council can have at most 64 agents`                                                                                                                                                                                                                                  |
| No in-scope items      | `An agent needs at least one in-scope item`                                                                                                                                                                                                                             |
| No signals             | `Each scope item needs at least one signal keyword`                                                                                                                                                                                                                     |
| Sub-agent count        | `An agent needs at least 2 sub-agents` / `An agent can have at most 4 sub-agents`                                                                                                                                                                                       |
| Sub-agent without tags | `A sub-agent needs at least one scope tag`                                                                                                                                                                                                                              |

Other field errors use zod's built-in wording, for example:

| Violation             | Path                            | Message                                                                                                   |
| --------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `"schemaVersion": 2`  | `schemaVersion`                 | `Invalid input: expected 1`                                                                               |
| Extra key on a member | `agents.0`                      | `Unrecognized key: "emoji"`                                                                               |
| `"shape": "cube"`     | `agents.0.avatar.shape`         | `Invalid option: expected one of "obelisk"\|"orb"\|"prism"\|"helix"\|"crown"\|"shard"\|"ring"\|"lattice"` |
| `"kind": "review"`    | `agents.0.subAgents.0.kind`     | `Invalid option: expected one of "check"\|"simulation"\|"draft"\|"estimate"`                              |
| Signal `"x"`          | `agents.0.scope.in.0.signals.0` | `Too small: expected string to have >=2 characters`                                                       |
| 25 signals            | `agents.0.scope.in.0.signals`   | `Too big: expected array to have <=24 items`                                                              |
| `"rate": 3`           | `agents.0.voice.rate`           | `Too big: expected number to be <=2`                                                                      |

### 3.2 Cross-field invariants

These are the governance rules, enforced by `checkCouncilInvariants` in `packages/shared/src/schema/council.ts`. Each message below is the exact text; quoted values are filled in from your config. The examples start from the [worked example](#5-worked-example) (members `execution`, `economics`, `security` at indexes 0, 1, 2).

| #   | Rule                                                                                                                            | Message                                                                                   | Example violation → path                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1   | No member may use the reserved id `all`.                                                                                        | `"all" is reserved (used by @all mentions)`                                               | `agents[0].id = "all"` → `agents.0.id`                                                                                       |
| 2   | Member ids are unique. The first member keeps the id; later ones are flagged.                                                   | `Duplicate agent id "execution"`                                                          | `agents[1].id = "execution"` → `agents.1.id`                                                                                 |
| 3a  | A member does not list the same tag twice in `scope.in`.                                                                        | `Scope tag "exec.milestones" is listed twice`                                             | second item of `execution` set to `exec.milestones` → `agents.0.scope.in.1.tag`                                              |
| 3b  | Each tag has exactly one owner. The first member in council order to declare a tag owns it; every later declaration is flagged. | `Scope tag "sec.threats" is already owned by "economics"; each tag has exactly one owner` | `economics` also declares `sec.threats` → `agents.2.scope.in.0.tag` (flagged on `security`, because `economics` comes first) |
| 4a  | Sub-agent ids are unique across the whole council, including within one member.                                                 | `Sub-agent id "threat-modeler" is already used by "economics"`                            | an `economics` sub-agent renamed `threat-modeler` → `agents.2.subAgents.0.id`                                                |
| 4b  | A sub-agent id must not equal a member id.                                                                                      | `Sub-agent id "security" is already used by an agent`                                     | `agents[1].subAgents[0].id = "security"` → `agents.1.subAgents.0.id`                                                         |
| 5   | Every sub-agent tag is one of its parent's in-scope tags.                                                                       | `Sub-agent tag "exec.capacity" is not in Economics & Unit Cost's in-scope list`           | `economics`'s first sub-agent adds `exec.capacity` → `agents.1.subAgents.0.scopeTags.2`                                      |
| 6a  | A member cannot defer to itself.                                                                                                | `An agent cannot defer to itself`                                                         | `economics` rule with `deferTo: "economics"` → `agents.1.scope.out.0.deferTo`                                                |
| 6b  | Every `deferTo` names a member of this council.                                                                                 | `Unknown agent "legal"`                                                                   | `deferTo: "legal"` → `agents.1.scope.out.0.deferTo`                                                                          |
| 7a  | A member does not watch the same tag twice.                                                                                     | `Tag "exec.capacity" is watched twice`                                                    | `economics.watches = ["exec.capacity", "exec.capacity"]` → `agents.1.watches.1`                                              |
| 7b  | Every watched tag is owned by some member.                                                                                      | `No agent owns the watched tag "prod.priority"`                                           | `economics.watches = ["prod.priority"]` → `agents.1.watches.0`                                                               |
| 7c  | A member cannot watch its own tag.                                                                                              | `An agent cannot watch its own tag "econ.roi"`                                            | `economics.watches = ["econ.roi"]` → `agents.1.watches.0`                                                                    |

Not checked: duplicate tags inside one sub-agent's `scopeTags`, duplicate signals, duplicate out-of-scope topics, and unique colours or avatar shapes. None of these break a session.

---

## 4. How the config drives a session

When a session starts, the server takes a snapshot of the council config and builds a lookup index (`indexCouncil` in `packages/shared/src/schema/council-index.ts`): tag → owner, tag → scope item, sub-agent → parent, tag → watchers. Every rule below reads from that index. Because the session keeps its own snapshot, editing or deleting a council later never changes past or running sessions.

**Council order matters.** The order of `agents` breaks ties in signal matching, picks the first eligible challenger in cross-examination, decides tag ownership on conflicts, and is the default order in which members answer.

### 4.1 Scope guardrail

Each member's LLM system prompt (`apps/server/src/agents/prompt-builder.ts`) lists its `scope.summary`, its in-scope tags with labels, its out-of-scope rules with their targets, every other member's id, name and summary, and its sub-agents' ids and tasks. The prompt only makes compliance easy; the deterministic guardrail (`enforceScope` in `apps/server/src/agents/scope-guardrail.ts`) then checks every draft before anything is shown:

| Draft problem                                                                                   | Result                                                                                           |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Claim with empty text                                                                           | Dropped.                                                                                         |
| Claim tag not owned by anyone in the council                                                    | Dropped.                                                                                         |
| Claim tag owned by another member                                                               | Dropped and **converted into a deferral** to the tag's owner, with the tag's label as the topic. |
| More than 8 claims in one turn                                                                  | Extra claims dropped.                                                                            |
| Citation of a sub-agent that does not exist, belongs to another member, or has not reported yet | Citation removed, claim kept.                                                                    |
| Deferral to itself                                                                              | Dropped.                                                                                         |
| Deferral to a known member                                                                      | Kept as is.                                                                                      |
| Deferral with no target or an unknown target                                                    | Routed by [deferral resolution](#42-deferral-resolution); dropped if nothing owns the topic.     |

In LLM mode a draft with violations is retried once with the list of violations and the allowed tags and sub-agents; the mock engine does not retry. Violations are recorded as audit-only `agent:scope_violation` events, never spoken. In goal mode, plan steps are tagged too: a step whose tag is not owned by the member proposing it is excluded from the plan (`apps/server/src/orchestrator/plan-builder.ts`).

What this means for authoring: **a member can only say what its tags cover**. If a lane is missing a tag, the member cannot make claims about that concern at all; give the concern a tag on the member that should own it.

### 4.2 Deferral resolution

`resolveDeferral` (`packages/shared/src/governance/deferral.ts`) decides who should receive a deferral that has no valid target:

1. **The member's own out-of-scope rules.** Each rule's `topic` is split into words; words of two letters or fewer and common stop words (`the`, `and`, `what`, `whether`, …) are ignored. The rule whose remaining words occur most often in the deferral topic wins; the first rule wins ties. The words match whole-word, case-insensitively, with an optional plural `s`/`es`.
2. **Otherwise, the other members' signals.** Every other member's in-scope items are scored by how many distinct signals occur in the topic. The highest score wins; ties go to the item earlier in council order.
3. If neither matches, the deferral is dropped.

Examples with the worked example below:

| Speaker     | Deferral topic                              | Routed to   | Why                                                                                                  |
| ----------- | ------------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------- |
| `execution` | "Is the MFA control adequate?"              | `security`  | Rule "Whether a security control is adequate" shares `control` and `adequate`.                       |
| `security`  | "The budget for the pen test"               | `economics` | No rule matches; `economics` signal `budget`.                                                        |
| `execution` | "the infrastructure bill and license spend" | `economics` | Rule "Budget and cost trade-offs" shares no word; signals `spend`, `infrastructure bill`, `license`. |

Write rule topics with the distinctive nouns a member is likely to use when it hits that topic, and do not rely on stop words.

### 4.3 Signals and hand-raises (domain pings)

Signals are matched by `matchSignals` (`packages/shared/src/governance/signals.ts`): whole words or phrases, case-insensitive, any run of whitespace counts as one space, and an optional plural `s` or `es` suffix. So `service` matches "Services", and `launch date` matches "launch dates", but `auth` does not match "author".

When the user talks to a spotlighted member, the server checks that member's reply against every listener (`detectDomainPings` in `apps/server/src/orchestrator/domain-ping.ts`). For each claim it picks the strongest trigger:

| Severity   | Trigger                                                                                                                |
| ---------- | ---------------------------------------------------------------------------------------------------------------------- |
| `critical` | The claim's tag is in the listener's `watches` **and** the claim text hits at least one of the listener's own signals. |
| `notable`  | The claim's tag is in the listener's `watches`.                                                                        |
| `info`     | No watched tag, but the text hits at least 2 signals of one of the listener's scope items.                             |

Each listener raises at most one hand per reply (its strongest trigger). Listeners already answering in the exchange, and listeners with a hand already raised, are skipped. In LLM mode, an optional review pass can drop or reword these hand-raises but never adds new ones. A raised hand does nothing until the user clicks it or mentions the member.

What this means for authoring:

- `watches` is the main lever. Watch the tags whose claims really change your lane's answer.
- Signals should be specific. A generic signal such as `team` or `first` makes `info` pings and signal routing fire on unrelated text. Prefer nouns and short phrases distinctive to the lane.
- Give each scope item several signals so that the 2-signal `info` threshold can be reached.

### 4.4 @mentions

The user can address members in the composer (`parseMentions` in `packages/shared/src/governance/mentions.ts`). Each member answers to these handles:

- its `id` (always resolves);
- its `name` as a handle: lowercased, apostrophes removed, every other run of non-alphanumerics turned into `-` ("Economics & Unit Cost" → `economics-unit-cost`, "Devil's Advocate" → `devils-advocate`);
- its `roleTitle` as a handle the same way ("Security Officer" → `security-officer`);
- the first word of its name handle, if it is at least 3 characters (`economics`).

`@all` always means the whole council, which is why `all` is a reserved member id. Ids always win. A secondary handle (name, role title, first word) that two members share resolves to neither, so it never picks a member by accident. Longer handles win, and a trailing suffix is tolerated: `@execution-please` resolves to `execution`. Text such as `a@b.com` never counts as a mention.

What this means for authoring: give members distinct names and role titles, and pick ids people will want to type.

### 4.5 Cross-examination

In debate mode, after every member has stated its position, the orchestrator runs cross-examination (`challengeCandidates` in `packages/shared/src/governance/intersections.ts`, used by `apps/server/src/orchestrator/council-session.ts`):

- A candidate pair is (challenger B, claim _c_ by A) where A owns `c.scopeTag`, B watches `c.scopeTag`, and B is not A.
- For each position message in council order, the first candidate whose challenger has not challenged yet is chosen. At most one challenge per message, at most one per challenger, at most 3 per session.
- The challenge and A's defense are ordinary turns, so the guardrail still holds each speaker to its own tags: B argues the impact on its lane, not whether A is right on A's own terms.

What this means for authoring: if you want two lanes to clash in debates, one of them must watch a tag of the other. A council in which nobody watches anything runs no cross-examination.

### 4.6 Sub-agents and the mock engine

All sub-agents run at the start of every session. Each sees only the user's prompt, its `task`, and the labels of its `scopeTags`, and returns one finding. Its parent can cite it in claims; citations to another member's sub-agents are stripped.

In mock mode (no LLM), text is generated from templates per sub-agent `kind` and turn type, filled from scope item labels and the prompt. Signals decide which scope items the prompt touches, and those are discussed first. So user-built councils work in mock mode with no extra authoring, as long as labels read well in a sentence and signals match the words users actually type.

---

## 5. Worked example

This council is trimmed from the built-in Strategy Council (`packages/shared/src/presets/strategy-council.ts`) to three members. The `architecture`, `product` and `contrarian` members were removed, along with every out-of-scope rule and watch that pointed at them, the `exec.dependencies`, `econ.pricing`, `econ.margins`, `sec.compliance` and `sec.abuse` items, and the sub-agents that covered them. It validates as is.

```json
{
  "schemaVersion": 1,
  "id": "launch-risk-review",
  "name": "Launch Risk Review",
  "description": "Delivery, cost and security review of a launch plan. Trimmed from the built-in Strategy Council: each member argues only inside its own lane.",
  "agents": [
    {
      "id": "execution",
      "name": "Execution & Delivery",
      "roleTitle": "Delivery Lead",
      "color": "#f2a33a",
      "avatar": { "shape": "prism" },
      "voice": { "rate": 1.1, "pitch": 1 },
      "scope": {
        "summary": "Milestones, sequencing, staffing capacity and blockers.",
        "in": [
          {
            "tag": "exec.milestones",
            "label": "Milestones",
            "signals": ["milestone", "deadline", "launch date", "timeline", "quarter", "week"]
          },
          {
            "tag": "exec.sequencing",
            "label": "Sequencing",
            "signals": ["sequence", "phase", "order", "first", "parallel", "critical path"]
          },
          {
            "tag": "exec.capacity",
            "label": "Staffing & capacity",
            "signals": ["team", "headcount", "capacity", "hire", "bandwidth", "engineers"]
          },
          {
            "tag": "exec.blockers",
            "label": "Blockers",
            "signals": ["blocker", "blocked", "risk to schedule", "delay", "slip", "waiting"]
          }
        ],
        "out": [
          { "topic": "Whether a security control is adequate", "deferTo": "security" },
          { "topic": "Budget and cost trade-offs", "deferTo": "economics" }
        ]
      },
      "watches": ["sec.controls"],
      "subAgents": [
        {
          "id": "critical-path-planner",
          "name": "Critical Path Planner",
          "task": "Order the work, find the critical path and place milestones on it.",
          "kind": "simulation",
          "scopeTags": ["exec.sequencing", "exec.milestones"]
        },
        {
          "id": "risk-blocker-tracker",
          "name": "Risk & Blocker Tracker",
          "task": "List schedule risks, capacity gaps and known blockers with owners.",
          "kind": "check",
          "scopeTags": ["exec.blockers", "exec.capacity"]
        }
      ]
    },
    {
      "id": "economics",
      "name": "Economics & Unit Cost",
      "roleTitle": "Economist",
      "color": "#c792ea",
      "avatar": { "shape": "crown" },
      "voice": { "rate": 0.95, "pitch": 0.95 },
      "scope": {
        "summary": "Costs, ROI and resource budget.",
        "in": [
          {
            "tag": "econ.costs",
            "label": "Cost drivers",
            "signals": ["cost", "spend", "infrastructure bill", "license", "expense", "opex"]
          },
          {
            "tag": "econ.roi",
            "label": "Return on investment",
            "signals": ["roi", "payback", "revenue", "return", "business case", "break even"]
          },
          {
            "tag": "econ.resource-budget",
            "label": "Resource budget",
            "signals": ["budget", "runway", "funding", "allocation", "capex", "burn"]
          }
        ],
        "out": [{ "topic": "Schedule and staffing plans", "deferTo": "execution" }]
      },
      "watches": ["exec.capacity"],
      "subAgents": [
        {
          "id": "cost-driver-estimator",
          "name": "Cost Driver Estimator",
          "task": "Estimate the main fixed and variable cost drivers and their ranges.",
          "kind": "estimate",
          "scopeTags": ["econ.costs", "econ.resource-budget"]
        },
        {
          "id": "budget-sensitivity-checker",
          "name": "Budget Sensitivity Checker",
          "task": "Stress the budget and ROI against pessimistic assumptions.",
          "kind": "check",
          "scopeTags": ["econ.roi", "econ.resource-budget"]
        }
      ]
    },
    {
      "id": "security",
      "name": "Security & Risk",
      "roleTitle": "Security Officer",
      "color": "#ef5f67",
      "avatar": { "shape": "shard" },
      "voice": { "rate": 0.9, "pitch": 0.85 },
      "scope": {
        "summary": "Threats, access control, data privacy and security controls.",
        "in": [
          {
            "tag": "sec.threats",
            "label": "Threat model",
            "signals": ["attack", "threat", "vulnerability", "exploit", "breach", "attacker"]
          },
          {
            "tag": "sec.access",
            "label": "Authentication & access",
            "signals": ["auth", "login", "permission", "role", "sso", "mfa"]
          },
          {
            "tag": "sec.data-privacy",
            "label": "Data privacy",
            "signals": ["pii", "personal data", "privacy", "retention", "consent", "encryption"]
          },
          {
            "tag": "sec.controls",
            "label": "Security controls",
            "signals": [
              "control",
              "review",
              "pen test",
              "hardening",
              "security requirement",
              "sign-off"
            ]
          }
        ],
        "out": [
          { "topic": "Schedule impact of security work", "deferTo": "execution" },
          { "topic": "Cost of security tooling", "deferTo": "economics" }
        ]
      },
      "watches": ["exec.sequencing"],
      "subAgents": [
        {
          "id": "threat-modeler",
          "name": "Threat Modeler",
          "task": "Identify assets, entry points and the most likely attack paths.",
          "kind": "simulation",
          "scopeTags": ["sec.threats"]
        },
        {
          "id": "access-data-guard",
          "name": "Access & Data Guard",
          "task": "Check who can reach which data and whether controls match its sensitivity.",
          "kind": "check",
          "scopeTags": ["sec.access", "sec.data-privacy", "sec.controls"]
        }
      ]
    }
  ]
}
```

What this council does at runtime:

- **Intersections** (watcher → owner: tags): `execution` → `security`: `sec.controls`; `economics` → `execution`: `exec.capacity`; `security` → `execution`: `exec.sequencing`. In a debate, Execution can challenge Security's claims on security controls, Economics can challenge Execution's claims on staffing, and Security can challenge Execution's claims on sequencing. Nobody can challenge Economics, because nobody watches an `econ.*` tag.
- **Hand-raises.** Suppose Security, in the spotlight, makes the claim "Every admin login needs MFA and a pen test before the launch date" tagged `sec.controls`. Execution watches `sec.controls` and the text hits its own signal `launch date`, so Execution raises a `critical` hand. Without the words "launch date" the same claim would only be `notable` for Execution. Economics watches no `sec.*` tag and the text hits none of its signals, so it stays quiet.
- **Mentions.** `@execution`, `@execution-delivery`, `@delivery-lead`; `@economics`, `@economics-unit-cost`, `@economist`; `@security`, `@security-risk`, `@security-officer`; and `@all`.
- **Deferrals.** See the table in [§4.2](#42-deferral-resolution).

The full presets are larger examples: `packages/shared/src/presets/strategy-council.ts` (6 members), `programming-council.ts` and `design-council.ts`. They are validated when the shared package is imported, so they are always valid.

---

## 6. Using a council: editor and HTTP API

### 6.1 In-app editor

Open **Councils** in the web app and sign in. `/councils/new` starts a new council; `/councils/<id>/edit` edits one of yours. The editor lives in `apps/web/src/ui/editor/`.

- **Two views of one draft.** The **Form** view edits members, lanes, out-of-scope rules, watches (toggle chips for every other member's tags) and sub-agents (with a tag picker limited to the member's own tags). The **JSON** view edits the raw document. Both validate live with `parseCouncilConfig`; the header shows "Valid council" or the number of issues, and each issue in the list jumps to its field. You can switch from JSON back to Form only when the JSON parses and has the basic shape the form needs.
- **Cascading edits in the form**, so references stay consistent:
  - renaming a member's id repoints every `deferTo` that named the old id (sub-agent ids are not renamed);
  - renaming a scope tag updates the member's sub-agents and every other member's `watches`;
  - removing a scope item removes its tag from the member's sub-agents and from others' `watches`;
  - removing a member removes every out-of-scope rule that deferred to it and every watch on its tags.
  - Editing the JSON view by hand does none of this; fix the reported issues yourself.
- **New members and items start valid.** "Add member" creates `member-<n>` with one scope item `m<n>.main`, two sub-agents and a distinct colour and shape. "Add scope item" creates `<domain>.item<n>` in the member's first domain. A new council starts with two such members. Up to 64 members and 4 sub-agents per member; a member cannot be removed below 2, and its last scope item cannot be removed.
- **Models** are picked from OpenRouter's catalogue in searchable dropdowns: the council's `models.member` / `models.subAgent` in the **Models** section, and `model` on each member and sub-agent. Choosing **inherit** removes the field (it is never saved as `null`). When the catalogue cannot be loaded, a full model id (`vendor/model`) can still be typed in.
- **Signals** are typed as comma-separated text; blanks are dropped and entries lowercased.
- **Import JSON** loads a `.json` file into the editor; review it, then save. When editing an existing council, the import keeps the current council id. **Export JSON** downloads the current draft (from the JSON tab as typed, or from the form) as `<id>.json`.
- **Saving** is enabled only when the draft is valid and changed. Server-side issues (for example an id that is already taken) appear in the same issue list.
- **The council id cannot change once saved.** To rename the id, export, change the id, and import as a new council.
- **Built-in councils (templates) are read-only.** The three presets are re-seeded from code on every server start. **Clone** on the councils page copies one server-side (`POST /councils/:id/clone`) and opens the copy in the editor. **Copy and edit** on a template's page, and opening its edit URL, start the editor from a copy with id `<id>-copy` (or `<id>-copy-2`, …) and name "<name> (copy)", saved only when you press **Create council**.
- **Deleting** a council does not affect past sessions; they keep their own snapshot of the config.

### 6.2 HTTP API

Routes are served under the `/api` prefix (`apps/server/src/modules/councils/councils.controller.ts`). Bodies are JSON.

Councils belong to accounts. Reads work for guests, who see only the built-in templates. Creating, cloning, changing and deleting need a signed-in session cookie (`401 AUTH_REQUIRED` otherwise). A council owned by someone else answers `404 COUNCIL_NOT_FOUND` everywhere, exactly like an unknown id. Council ids are unique across all accounts.

| Method and path                | Body                      | Success                                                                                                                         | Errors                                                                                                                  |
| ------------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `GET /api/councils`            | none                      | `200` list of summaries: the built-ins first, then your own, each by name                                                       | none                                                                                                                    |
| `GET /api/councils/:id`        | none                      | `200` council record                                                                                                            | `422` malformed id, `404 COUNCIL_NOT_FOUND`                                                                             |
| `POST /api/councils/validate`  | council JSON              | `200` `{ "ok": true, "issues": [] }` or `{ "ok": false, "issues": [...] }`                                                      | none: always `200`, nothing is saved                                                                                    |
| `POST /api/councils`           | council JSON              | `201` council record                                                                                                            | `422 VALIDATION_FAILED`, `409 COUNCIL_EXISTS` (its `issues` suggest a free id)                                          |
| `POST /api/councils/:id/clone` | optional `{ id?, name? }` | `201` record of the copy, owned by you. Defaults: name "<name> (copy)", the first free id from the name you give or `<id>-copy` | `404 COUNCIL_NOT_FOUND`, `409 COUNCIL_EXISTS` (only when you pass a taken `id`)                                         |
| `PUT /api/councils/:id`        | council JSON              | `200` council record                                                                                                            | `422 VALIDATION_FAILED` (also when the body's `id` differs from `:id`), `404 COUNCIL_NOT_FOUND`, `403 PRESET_READ_ONLY` |
| `DELETE /api/councils/:id`     | none                      | `204` no body                                                                                                                   | `422` malformed id, `404 COUNCIL_NOT_FOUND`, `403 PRESET_READ_ONLY`                                                     |

A summary is `{ id, name, description, isPreset, ownerId, agentCount, updatedAt }`. A council record is `{ id, name, description, config, isPreset, ownerId, createdAt, updatedAt }`; `ownerId` is null for the built-ins, where `config` is the normalised council and the timestamps are ISO 8601 strings.

Every error has the same body shape: a stable machine code in `error`, a human `message`, and `issues` for validation failures.

`422` (invalid council, same issues as `/validate`):

```json
{
  "error": "VALIDATION_FAILED",
  "message": "The council configuration is invalid",
  "issues": [
    {
      "path": "agents.1.watches.0",
      "message": "No agent owns the watched tag \"prod.priority\""
    }
  ]
}
```

`422` on `PUT` when the body's id does not match the URL:

```json
{
  "error": "VALIDATION_FAILED",
  "message": "The council id cannot change",
  "issues": [{ "path": "id", "message": "Expected \"launch-risk-review\"" }]
}
```

`409` on `POST` when the id is taken, by a saved council or a built-in:

```json
{
  "error": "COUNCIL_EXISTS",
  "message": "A council with id \"launch-risk-review\" already exists"
}
```

`403` on `PUT` or `DELETE` of a built-in:

```json
{
  "error": "PRESET_READ_ONLY",
  "message": "\"Strategy Council\" is built in; save a copy under a new id to change it"
}
```

A malformed `:id` in the URL is a `422` with message `The request is invalid` and an issue at the empty path, for example `Council id must be a lowercase slug like "security-risk"`.

On `PUT`, the checks run in this order: body validation, id match, existence (`404`), built-in (`403`).

Validate without saving (the server listens on `SERVER_PORT`, default `8787`):

```bash
curl -s -X POST http://localhost:8787/api/councils/validate \
  -H 'content-type: application/json' \
  --data @launch-risk-review.json
```

Sessions refer to a council by id (`councilId` when creating a session) and copy its config at that moment.

---

## 7. Authoring checklist

- Every member has a lane of one or more tags, and every concern you expect the council to discuss has a tag on exactly one member.
- Tags follow `domain.item`; keep one domain per member for readability.
- Each scope item has several specific signal keywords that users and other members will actually write.
- Out-of-scope rules cover the topics each member is most likely to stray into, worded with distinctive nouns, pointing at the member that owns them.
- `watches` lists only the other members' tags whose claims change this member's answer. That is what enables cross-examination and strong hand-raises.
- Each member has 2 to 4 sub-agents whose tasks are self-contained briefs and whose tags sit inside the member's lane.
- Ids are short, lowercase and easy to type after `@`; names and role titles are distinct across members.
- Run `POST /api/councils/validate` or watch the editor's validity badge before saving.
