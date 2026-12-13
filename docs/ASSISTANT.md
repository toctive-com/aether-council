# The platform assistant

The assistant is a conversational way to run AetherCouncil. You can ask it to design, create, edit and delete councils (members, lanes, sub-agents), start and find sessions, and explain how the platform works. It never changes anything on its own: every change is a **proposal** that you review and then confirm or reject.

This guide covers what the assistant can do, how its safety model works, demo and live mode, the HTTP API, the data model and the limitations. For the code layout see [ARCHITECTURE.md §7](ARCHITECTURE.md#7-the-platform-assistant). The original design notes are in [PLAN.md](PLAN.md).

## Accounts

The assistant needs an account: guests see a prompt to sign in. Each user's conversations and proposals are private, and the assistant works only with what that user can see: the built-in templates plus their own councils and sessions. It cannot find, change or delete anyone else's councils, and a council it creates belongs to the user who confirmed it. If the council's id was taken by the time you confirm (ids are shared across accounts), it is created under the next free id, for example `launch-review-2`.

## Panel and page

The assistant has two views of the same conversation.

| View                                                   | Opens with                                                               | Best for                                                                                                                                                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Side panel**, available on every page except its own | The **Assistant** button in the top bar, or **Ctrl+K** (**⌘K** on a Mac) | Quick requests about the page you are on. On a council page, "this council" means that council. The panel is not modal, so the page behind it stays usable. On a phone it covers the full screen. |
| **Full page** at `/assistant`                          | **Open full page** in the panel                                          | Longer work. It adds the conversation list (switch, start new, delete) and a **live preview**: the 2D hall and roster of the council that the latest pending proposal would create or change.     |

**Open in panel** on the full page goes back to the page you came from, with the panel open on the same conversation. The active conversation is remembered in the browser (`localStorage` key `aether:assistant-conversation`).

Keyboard behaviour:

- **Ctrl/⌘+K** opens the panel and focuses the message box. If the panel is open but focus is on the page, it moves focus to the message box. If focus is already in the panel, it closes the panel. On `/assistant` it focuses the message box.
- **Escape** closes the panel and returns focus to the **Assistant** button. If the demo-mode command list is open, Escape closes that first.
- **Enter** sends a message. **Shift+Enter** starts a new line.

## The proposal safety model

Read requests run right away: listing councils or sessions, showing a council or session, and explaining a topic. Each lookup appears as a chip above the reply (for example "✓ Read Strategy Council (6 members)").

A request that would change something produces a proposal card instead. Each card shows the proposal's kind, status and summary, followed by a preview:

| Kind             | Card label       | Preview                                                                                            | Confirm button |
| ---------------- | ---------------- | -------------------------------------------------------------------------------------------------- | -------------- |
| `create_council` | New council      | The full new council: members with colour, role, lanes and sub-agents                              | Confirm        |
| `edit_council`   | Council change   | A diff: council fields, members added, removed and changed (lanes, sub-agents, deferrals, watches) | Confirm        |
| `delete_council` | Council deletion | A warning with the member count; deleting cannot be undone                                         | Delete council |
| `start_session`  | New session      | Council, mode and prompt                                                                           | Confirm        |

The card also lists **notes**: cascades the change causes. For example, "Product & Scope no longer defers to Economics on pricing" when a member is removed, or a description that was regenerated (see below).

A proposal has one of these statuses:

| Status     | Shown as         | Meaning                                                                                                                                                |
| ---------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pending`  | Awaiting your OK | Waiting for **Confirm** or **Reject**. Nothing has changed yet.                                                                                        |
| `applied`  | Applied          | Done. The card links to the council (**Open council**, **Edit**) or the session (**Open session**, **Replay**). The current page refreshes.            |
| `rejected` | Rejected         | You rejected it. Nothing was changed.                                                                                                                  |
| `stale`    | Out of date      | The council changed (or was deleted) after the proposal was made, so it was not applied. Ask again and the assistant redoes it on the current version. |
| `failed`   | Failed           | It could not be applied for another reason, for example the new council's id was taken in the meantime. The card says why.                             |

**Staleness.** An edit or delete proposal stores the council's `updatedAt` from when it was proposed (`baseUpdatedAt`). Confirming compares that with the council as it is now. If anyone changed the council in between (the editor, the API, another proposal), the proposal becomes `stale` and the API answers 409 `PROPOSAL_STALE`. A change is never applied on top of a version you did not see.

**Server-side checks.** Proposals are validated with the same rules as the council editor and the API (`parseCouncilConfig`), so an invalid council can't be proposed. Built-in councils are read-only. The assistant says so and offers to copy one instead. Decisions on a conversation are processed one at a time, and a proposal can be decided only once (409 `PROPOSAL_DECIDED`).

**Generated descriptions.** A council the assistant creates without a description gets a generated one: "Launch Review: a council of 3 members — Legal, Finance, Ops." If the council still has that exact text when its name or members change, the edit regenerates it and adds a note. A description someone wrote, or one set in the same edit, is never touched.

## What it can do

The assistant works through a fixed set of tools. The live model picks tools itself. In demo mode, each command maps to one tool.

| Tool                     | Kind     | Effect                                                                                                                                                        |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_councils`          | read     | The templates and your own councils with their member counts; templates are marked read-only                                                                  |
| `get_council`            | read     | One council in full: members, lanes, sub-agents, deferrals, watches, with links                                                                               |
| `list_sessions`          | read     | Recent sessions with status and links to open, replay and export (up to 50)                                                                                   |
| `get_session`            | read     | One session's status, council, mode and prompt                                                                                                                |
| `list_models`            | read     | OpenRouter models that can run a council (those with structured outputs), with prices and context size; `query` filters by words in the id or name (up to 40) |
| `explain`                | read     | Answers from the bundled platform knowledge (`apps/server/src/assistant/knowledge.ts`): modes, floor, sub-agents, scopes, editor rules, exports, and more     |
| `propose_council`        | proposal | A whole new council from a brief, or a copy of an existing council (`basedOn`) with changes                                                                   |
| `propose_council_edit`   | proposal | A list of edit operations on one council, applied to a copy and validated                                                                                     |
| `propose_council_delete` | proposal | Delete a user council                                                                                                                                         |
| `propose_session`        | proposal | Start a session: council, mode (`problem`, `debate`, `goal`) and prompt                                                                                       |

The edit operations are pure functions in `packages/shared/src/assistant/edits.ts`: `rename_council`, `set_description`, `set_council_models`, `set_head`, `set_web_search`, `add_member`, `update_member`, `remove_member`, `add_lane`, `remove_lane`, `add_sub_agent`, `update_sub_agent`, `remove_sub_agent`, `add_deferral`, `remove_deferral` and `set_watches`. Members, lanes and sub-agents can be named by id or by name. `set_council_models` sets the council's `models.member` / `models.subAgent`, and `update_member` / `update_sub_agent` accept `model`; a `null` model removes the choice so it inherits again (see [COUNCIL_CONFIG.md](COUNCIL_CONFIG.md)). `set_head` sets the Head of Council's `name`, `instructions` and `model`; `null` resets one to its default. `set_web_search` sets who searches the web in the council's sessions (`off`, `sub_agents`, `everyone`; `off` removes the `web` setting); in demo mode "turn on web search for X" picks `sub_agents` and "let members search the web in X" picks `everyone`. Diffs show an unset model as "(inherited)" and web search that is off as "Off". Removing a member or a lane also removes other members' deferrals to it and watches of it, and each of these cascades is listed as a note. New members, lanes and sub-agents get generated ids, colours, silhouettes, scope tags and signal keywords (`packages/shared/src/assistant/defaults.ts`).

## Demo mode

With `LLM_PROVIDER=mock` (the default, no API key needed), a deterministic command interpreter answers instead of a model. The header shows **Demo mode · fixed commands**. Click it to see the command list. Matching ignores letter case, quotes around names and trailing punctuation. A council can be named by id, by name, or by name without the word "council" (so "strategy" means "Strategy Council"). On a council's page, "this council", "this" and "it" mean that council. Anything the interpreter doesn't understand gets an honest reply that lists what it can do.

The canonical command list is `DEMO_COMMANDS` in [`packages/shared/src/assistant/demo-commands.ts`](../packages/shared/src/assistant/demo-commands.ts). The server's patterns (`apps/server/src/assistant/rule-brain.ts`), its `help` reply and the web's command list all use it, and the tests check that every example matches its own command. In the list below, X is a council, Y a member, Z a new name, S a sub-agent, A/B/C are names, P is a prompt and M is an OpenRouter model id (or `default` to inherit again).

| Command          | Examples                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| help             | `help`                                                                                                                                           |
| list councils    | `list councils` · `show councils`                                                                                                                |
| list sessions    | `list sessions` · `recent sessions`                                                                                                              |
| show a council   | `show council X` · `what's in X`                                                                                                                 |
| create a council | `create a council called X with members A, B and C`                                                                                              |
| add a sub-agent  | `add sub-agent S to Y in X`                                                                                                                      |
| add a member     | `add a member Y to X with sub-agents A and B` · `add member Y to X`                                                                              |
| remove sub-agent | `remove sub-agent S from Y in X`                                                                                                                 |
| remove a member  | `remove Y from X`                                                                                                                                |
| rename a council | `rename X to Z`                                                                                                                                  |
| list models      | `list models` · `list models matching haiku`                                                                                                     |
| set a model      | `use model M for X` · `use model M for sub-agents in X` · `use model M for Y in X` · `use model M for the head of X` · `use model default for X` |
| delete a council | `delete council X`                                                                                                                               |
| start a session  | `start a debate with X about P` · `start a problem session with X about P` · `debate P with X`                                                   |
| explain          | `what is spotlight?` · `how do exports work?` · `explain deferrals`                                                                              |

In demo mode a new member gets one lane named after it and, unless you name sub-agents, a "Researcher" and a "Reviewer" sub-agent. A model id must be in the OpenRouter catalogue; an unknown one gets a reply pointing to `list models` instead of a proposal (unless the catalogue cannot be reached). Every E2E test runs against demo mode.

## Live mode

With a live provider (`LLM_PROVIDER=openrouter`, `openai`, `anthropic` or `gemini`; see the README), the configured model drives the assistant on the **council tier** (`COUNCIL_MODEL`). The header shows the provider and model.

- **Action loop, not native tool calling.** Each step is one schema-constrained completion returning `{ say, tool, argumentsJson }`, so the same code works on every provider. The server validates the arguments with the tool's zod schema. Invalid arguments go back to the model as a tool error so it can correct itself, and a reply that is not valid JSON gets one repair retry. A turn ends at `tool: "none"` or at a proposal, so there is at most one proposal per message.
- **Limits per user message** (`LLM_BRAIN_DEFAULTS` in `apps/server/src/assistant/llm-brain.ts`): 6 steps, 8,000 output tokens per call, a budget of 150,000 fresh tokens across all steps, a 90-second timeout per call, and the newest 12,000 characters of earlier conversation in each prompt. Replies are capped at 2,000 characters and messages at 4,000. `SESSION_TOKEN_BUDGET` does not apply to the assistant.
- **Caching.** Calls go through the same `llm_cache` as sessions, so `LLM_REPLAY=1` applies to the assistant too.
- **Errors.** You see a plain sentence, such as "I couldn't reach the language model…", never a stack trace. The server logs the cause at warn level: provider, model, error class, HTTP status and a redacted message, never the prompt.
- **`LLM_TEMPERATURE`.** By default no temperature is sent. Recent Claude models and many reasoning models reject one, and because requests set `provider.require_parameters`, OpenRouter then answers 404 "No endpoints found that can handle the requested parameters". The assistant and session errors explain this case. Set `LLM_TEMPERATURE` only for models that accept it.

## HTTP API

All routes are under `/api/assistant`. Errors use the app-wide shape `{ "error": "<CODE>", "message": "…", "issues"?: [...] }`. The shapes are zod schemas in `packages/shared/src/assistant/protocol.ts`.

| Method & path                      | Body                                                   | Success                                                         | Notable errors                                                         |
| ---------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `GET /status`                      |                                                        | 200 `{ brain: "rules" \| "llm", provider, model \| null }`      |                                                                        |
| `POST /conversations`              | `{ title? }` (optional body)                           | 201 `AssistantConversation`                                     | 422                                                                    |
| `GET /conversations`               |                                                        | 200 `AssistantConversationSummary[]`, newest first              |                                                                        |
| `GET /conversations/:id`           |                                                        | 200 `AssistantConversation` (messages and proposals)            | 404 `CONVERSATION_NOT_FOUND`                                           |
| `DELETE /conversations/:id`        |                                                        | 204 (its messages and proposals go with it)                     | 404 `CONVERSATION_NOT_FOUND`                                           |
| `POST /conversations/:id/messages` | `{ text, context: { route, councilId?, sessionId? } }` | 200 `{ messages: [user, assistant], proposals: [...] }`         | 404 `CONVERSATION_NOT_FOUND`, 422 (empty or too long)                  |
| `POST /proposals/:id/confirm`      |                                                        | 200 `{ proposal }` (`applied`, or `failed` with `result.error`) | 404 `PROPOSAL_NOT_FOUND`, 409 `PROPOSAL_STALE`, 409 `PROPOSAL_DECIDED` |
| `POST /proposals/:id/reject`       |                                                        | 200 `{ proposal }` (`rejected`)                                 | 404 `PROPOSAL_NOT_FOUND`, 409 `PROPOSAL_DECIDED`                       |

Main shapes:

- `AssistantConversation`: `{ id, title, createdAt, updatedAt, messages: AssistantMessage[], proposals: AssistantProposal[] }`. The title defaults to the first message.
- `AssistantMessage`: `{ seq, role: "user" | "assistant", text, createdAt, proposalId | null, trace: [{ tool, ok, summary }] }`.
- `AssistantProposal`: `{ id, conversationId, kind, status, summary, councilId, before, after, baseUpdatedAt, diff, notes, session, result: { councilId?, sessionId?, error? } | null, createdAt, decidedAt }`. `before` and `after` are full council configs, and `diff` is `diffCouncils(before, after)`.

Every decision also appends a short assistant message to the conversation (for example "Created council “Launch Review”…"). Messages and decisions on one conversation are processed in order.

## Data model

Migration `apps/server/drizzle/0002_assistant.sql` (Drizzle schema in `apps/server/src/persistence/schema.ts`):

| Table                     | Key                      | Contents                                                                                                                                                                          |
| ------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assistant_conversations` | `id`                     | Title, created and updated timestamps (listed newest first)                                                                                                                       |
| `assistant_messages`      | `(conversation_id, seq)` | Role, text, `tool_trace` JSONB, optional `proposal_id`. Cascades on conversation delete                                                                                           |
| `assistant_proposals`     | `id`                     | `conversation_id`, kind, `payload` JSONB (summary, before, after, diff, notes, session), `base_updated_at`, status, `result` JSONB, decided time. Cascades on conversation delete |

There is a single local user, so conversations are not scoped to accounts.

## Limitations

- Replies arrive whole, with a "Working…" indicator; they are not streamed token by token.
- There is no undo after you confirm. Councils can be edited again, and a deletion asks first.
- There are no multi-user permissions. Everyone who can reach the server sees every conversation.
- The assistant can't change a session that is already running. Sessions keep the council snapshot they started with.
- Demo mode understands only the commands listed above. It doesn't design councils from a free-form brief; use a live model for that.
- Built-in councils are read-only, here as everywhere else. Ask for a copy, then change the copy.
