import { randomUUID } from 'node:crypto';
import {
  CouncilConfigSchema,
  MAX_LINKS_PER_MESSAGE,
  MAX_LINKS_PER_SESSION,
  buildAgentMessagePayload,
  canSeeSource,
  challengeCandidates,
  extractLinks,
  formatDeferralLine,
  headModelOf,
  headNameOf,
  indexCouncil,
  normalizeUrl,
  parseMentions,
  webSearchModeOf,
  type AgentEntry,
  type AgentId,
  type CouncilConfig,
  type CouncilEvent,
  type CouncilIndex,
  type HeadAction,
  type PlanStep,
  type SessionMode,
  type SessionPhase,
  type SessionView,
  type SourceId,
  type SourceView,
  type SubAgentId,
  type TurnKind,
  type WebSearchMode,
} from '@aether/shared';
import { awarenessLines, findingsFor } from '../agents/awareness.js';
import { foundPagesNote } from '../agents/prompt-builder.js';
import {
  enforceScope,
  formatViolationsForRepair,
  type AgentDraft,
  type GuardrailResult,
} from '../agents/scope-guardrail.js';
import type {
  CouncilEngine,
  EngineDraft,
  EngineSession,
  FoundPage,
  PriorClaim,
  StepRef,
  SubAgentFinding,
} from '../engine/types.js';
import { describeEntry, headSummary, readMessages, sessionDigest } from '../head/digest.js';
import { RuleHeadBrain } from '../head/rule-head.js';
import type {
  HeadAudience,
  HeadBrain,
  HeadReplyDraft,
  HeadToolResult,
  HeadTools,
} from '../head/types.js';
import type { LinkReader } from '../web/link-reader.js';
import { BeatGate, type Pacing } from './beat-gate.js';
import { systemClock, type Clock } from './clock.js';
import { createLimiter, mapWithConcurrency } from './concurrency.js';
import { foundPageSource, knownSource, pagesByUrl, resolveSourceRefs } from './found-pages.js';
import { detectDomainPings } from './domain-ping.js';
import { SessionEventLog, type EventListener } from './event-log.js';
import { buildExecutionPlan } from './plan-builder.js';
import { speechChunks } from './speech.js';
import { buildSummary } from './summary-builder.js';

/**
 * Lifecycle of a session, as seen by commands:
 * - idle:          created, round not started
 * - running:       the council round is in progress (Mode A, plus Mode C in debates)
 * - awaiting_user: round finished; spotlight, follow-ups, invites are accepted (Mode B)
 * - busy:          agents are answering a user message or an invitation
 * - closed:        completed, cancelled or failed; only reads remain
 */
export type SessionStatus = 'idle' | 'running' | 'awaiting_user' | 'busy' | 'closed';

export type SessionCommand =
  'start' | 'spotlight' | 'message' | 'invite' | 'dismissPing' | 'pacing' | 'askHead' | 'close';

/** Which commands each status accepts. The single source of truth for 409 responses. */
export const COMMAND_RULES: Readonly<Record<SessionCommand, readonly SessionStatus[]>> = {
  start: ['idle'],
  spotlight: ['awaiting_user'],
  message: ['awaiting_user'],
  invite: ['awaiting_user'],
  dismissPing: ['awaiting_user', 'busy'],
  pacing: ['idle', 'running', 'awaiting_user', 'busy'],
  // The Head of Council answers from whatever has happened so far, even mid-round.
  askHead: ['running', 'awaiting_user', 'busy'],
  close: ['idle', 'running', 'awaiting_user', 'busy'],
};

export type SessionCommandErrorCode =
  'INVALID_STATE' | 'UNKNOWN_AGENT' | 'NO_PENDING_PING' | 'EMPTY_MESSAGE' | 'HEAD_BUSY';

export class SessionCommandError extends Error {
  override readonly name = 'SessionCommandError';
  constructor(
    readonly code: SessionCommandErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface SessionTiming {
  /** Pause between streamed words at 1x speed. */
  tokenDelayMs: number;
  /** Pause after each sub-agent report at 1x speed. */
  subAgentDelayMs: number;
  /** Pause after each speaking turn at 1x speed. */
  turnGapMs: number;
}

export interface SessionLimits {
  subAgentConcurrency: number;
  /** Council turns drafted ahead in parallel; presentation stays one speaker at a time. */
  draftConcurrency: number;
  maxChallenges: number;
  maxClaimsPerTurn: number;
}

export interface CouncilSessionOptions {
  council: CouncilConfig;
  mode: SessionMode;
  prompt: string;
  engine: CouncilEngine;
  sessionId?: string;
  seed?: number;
  clock?: Clock;
  pacing?: Partial<Pacing>;
  timing?: Partial<SessionTiming>;
  limits?: Partial<SessionLimits>;
  models?: { councilModel?: string; subAgentModel?: string };
  /** Reads the pages behind the user's links; absent = links stay plain text (guests). */
  linkReader?: LinkReader;
}

export const DEFAULT_TIMING: SessionTiming = {
  tokenDelayMs: 45,
  subAgentDelayMs: 300,
  turnGapMs: 500,
};
export const DEFAULT_LIMITS: SessionLimits = {
  subAgentConcurrency: 4,
  draftConcurrency: 4,
  maxChallenges: 3,
  maxClaimsPerTurn: 8,
};

/** The demo Head, for engines that bring none of their own. */
const DEMO_HEAD: HeadBrain = new RuleHeadBrain();
const MAX_HEAD_REPLY = 8000;
const MAX_HEAD_CITATIONS = 40;

interface TurnSpec {
  agentId: AgentId;
  turnKind: TurnKind;
  isSpotlightDiscussion: boolean;
  inReplyToMessageId?: string;
  produce: (repairFeedback: string | undefined) => Promise<EngineDraft>;
}

/** A validated draft waiting to be spoken, or the reason the engine could not produce one. */
type DraftOutcome =
  | {
      ok: true;
      result: GuardrailResult;
      earlier: readonly GuardrailResult[];
      dropped: ReadonlySet<number>;
      /** Pages the member's web search found, by normalised URL; cited ones become sources. */
      found: ReadonlyMap<string, FoundPage>;
    }
  | { ok: false; error: string };

interface TurnResult {
  messageId: string;
  result: GuardrailResult;
  /** Indexes of draft claims the guardrail dropped (used to map plan steps). */
  droppedClaimIndexes: ReadonlySet<number>;
}

/**
 * One council session: runs the round (Mode A, with cross-examination in debates and
 * plan synthesis for goals) and then serves the spotlight discussion (Mode B). Every
 * observable change is an event in `log`; `view` is the reduced state.
 */
export class CouncilSession {
  readonly id: string;
  readonly council: CouncilConfig;
  readonly index: CouncilIndex;
  readonly mode: SessionMode;
  readonly prompt: string;
  readonly seed: number;

  private readonly engine: CouncilEngine;
  private readonly log: SessionEventLog;
  private readonly gate: BeatGate;
  private readonly timing: SessionTiming;
  private readonly limits: SessionLimits;
  private readonly models: { councilModel?: string; subAgentModel?: string };
  private readonly abort = new AbortController();
  private readonly failedSubAgents = new Set<string>();
  private statusValue: SessionStatus = 'idle';
  private task: Promise<void> | null = null;
  /** The Head of Council's current turn; runs alongside the round and member replies. */
  private headTask: Promise<void> | null = null;
  private messageCounter = 0;
  private started = false;
  private readonly linkReader: LinkReader | null;
  private sourceCounter = 0;
  /** Links read or being read (normalised URL), so a link sent twice is read once. */
  private readonly linksSeen = new Set<string>();
  /** Who searches the web: the council's setting, or 'off' when the engine cannot search. */
  private readonly webSearch: WebSearchMode;

  constructor(options: CouncilSessionOptions) {
    this.council = CouncilConfigSchema.parse(options.council);
    this.index = indexCouncil(this.council);
    this.mode = options.mode;
    this.prompt = options.prompt.trim();
    if (this.prompt.length === 0)
      throw new SessionCommandError('EMPTY_MESSAGE', 'The prompt is empty');
    this.seed = options.seed ?? Math.floor(Math.random() * 2 ** 31);
    this.id = options.sessionId ?? randomUUID();
    this.engine = options.engine;
    this.timing = { ...DEFAULT_TIMING, ...options.timing };
    this.limits = { ...DEFAULT_LIMITS, ...options.limits };
    this.models = options.models ?? options.engine.models ?? {};
    this.linkReader = options.linkReader ?? null;
    const wanted = webSearchModeOf(this.council);
    this.webSearch = this.engine.webSearch === true ? wanted : 'off';
    const clock = options.clock ?? systemClock;
    this.log = new SessionEventLog(this.id, clock);
    this.gate = new BeatGate(clock, options.pacing, (pacing) => {
      if (this.started) this.log.append('session:pacing', pacing);
    });
  }

  /* --------------------------------------------------------------- reads */

  get status(): SessionStatus {
    return this.statusValue;
  }

  get view(): SessionView {
    return this.log.view;
  }

  get pacing(): Pacing {
    return this.gate.pacing;
  }

  events(afterSeq = 0): readonly CouncilEvent[] {
    return this.log.since(afterSeq);
  }

  subscribe(listener: EventListener): () => void {
    return this.log.subscribe(listener);
  }

  /** Resolves when the current round or reply, and any Head turn, finish (never rejects). */
  async settled(): Promise<void> {
    await this.task?.catch(() => undefined);
    await this.headTask;
    // The Head may have started member replies (a new task) while it was working.
    await this.task?.catch(() => undefined);
  }

  /** The name the Head of Council goes by in this session. */
  get headName(): string {
    return headNameOf(this.council);
  }

  /* ------------------------------------------------------------ commands */

  /** Starts the council round. Resolves when the round ends; failures become events. */
  start(): Promise<void> {
    this.guard('start');
    this.statusValue = 'running';
    return this.track(async () => {
      await this.runRound();
      this.statusValue = 'awaiting_user';
    });
  }

  setPacing(change: { speed?: number; paused?: boolean }): void {
    this.guard('pacing');
    if (change.speed !== undefined) this.gate.setSpeed(change.speed);
    if (change.paused === true) this.gate.pause();
    if (change.paused === false) this.gate.resume();
  }

  /** Advances one beat while paused. */
  step(): void {
    this.guard('pacing');
    this.gate.step();
  }

  /** Puts one agent in the spotlight (others listen), or clears it with `null`. */
  spotlight(agentId: AgentId | null): void {
    this.guard('spotlight');
    if (agentId !== null) this.requireAgent(agentId);
    if (this.view.spotlightAgentId === agentId) return;
    this.log.append('spotlight:changed', { councilAgentId: agentId });
    if (agentId === null) {
      for (const id of this.index.agentIds) {
        if (this.view.agents[id]?.pendingPing) {
          this.log.append('agent:ping_resolved', { councilAgentId: id, resolution: 'expired' });
        }
      }
    }
    this.log.append('session:phase', { phase: agentId === null ? 'awaiting_user' : 'spotlight' });
  }

  /**
   * Sends a user message. In the spotlight, the spotlighted agent answers first, then any
   * `@mentioned` agents (`@all` = everyone). Without a spotlight, mentioned agents answer,
   * or the whole council when nobody is mentioned.
   */
  sendUserMessage(text: string): Promise<void> {
    this.guard('message');
    const body = text.trim();
    if (body.length === 0) throw new SessionCommandError('EMPTY_MESSAGE', 'The message is empty');

    const target = this.view.spotlightAgentId;
    const { mentions } = parseMentions(this.index, body);
    const messageId = this.nextMessageId();
    this.log.append('user:message', {
      messageId,
      text: body,
      targetAgentId: target,
      mentions: [...mentions],
    });

    const mentioned = mentions.includes('all') ? this.index.agentIds : mentions;
    let responders = [...new Set([...(target ? [target] : []), ...mentioned])];
    if (responders.length === 0) responders = [...this.index.agentIds];

    this.statusValue = 'busy';
    this.log.append('session:exchange', { state: 'started' });
    return this.track(async () => {
      await this.readLinks(body, messageId);
      for (const agentId of responders) {
        const turn = await this.speakTurn({
          agentId,
          turnKind: agentId === target ? 'spotlight_reply' : 'invited',
          isSpotlightDiscussion: target !== null,
          produce: (repairFeedback) =>
            this.engine.draftReply(
              this.engineSession(),
              {
                agentId,
                findings: this.findings(agentId),
                trigger: { kind: 'user', text: body },
                history: awarenessLines(this.index, this.view),
                ...(repairFeedback ? { repairFeedback } : {}),
              },
              { signal: this.abort.signal },
            ),
        });
        if (turn && agentId === target) await this.raiseHands(target, turn, new Set(responders));
      }
      this.settleExchange();
    });
  }

  /** Lets a listener whose hand is raised speak on its slice. */
  invite(agentId: AgentId): Promise<void> {
    this.guard('invite');
    this.requireAgent(agentId);
    const ping = this.view.agents[agentId]?.pendingPing;
    if (!ping) throw new SessionCommandError('NO_PENDING_PING', `${agentId} has not raised a hand`);
    this.log.append('agent:ping_resolved', { councilAgentId: agentId, resolution: 'invited' });

    const source = this.agentEntry(ping.triggeringMessageId);
    const claim = source?.claims.find((c) => c.scopeTag === ping.scopeTag) ?? source?.claims[0];
    this.statusValue = 'busy';
    this.log.append('session:exchange', { state: 'started' });
    return this.track(async () => {
      if (source && claim) {
        const triggeringClaim: PriorClaim = {
          agentId: source.agentId,
          messageId: source.messageId,
          claim,
        };
        await this.speakTurn({
          agentId,
          turnKind: 'invited',
          isSpotlightDiscussion: this.view.spotlightAgentId !== null,
          inReplyToMessageId: source.messageId,
          produce: (repairFeedback) =>
            this.engine.draftReply(
              this.engineSession(),
              {
                agentId,
                findings: this.findings(agentId),
                trigger: {
                  kind: 'ping',
                  reasonInScope: ping.reasonInScope,
                  scopeTag: ping.scopeTag,
                  triggeringClaim,
                },
                history: awarenessLines(this.index, this.view),
                ...(repairFeedback ? { repairFeedback } : {}),
              },
              { signal: this.abort.signal },
            ),
        });
      }
      this.settleExchange();
    });
  }

  /** Hands the floor back to the user after a message or invitation has been answered. */
  private settleExchange(): void {
    if (this.statusValue !== 'busy') return; // closed meanwhile: the session has ended
    this.statusValue = 'awaiting_user';
    this.log.append('session:exchange', { state: 'settled' });
  }

  dismissPing(agentId: AgentId): void {
    this.guard('dismissPing');
    this.requireAgent(agentId);
    if (!this.view.agents[agentId]?.pendingPing) {
      throw new SessionCommandError('NO_PENDING_PING', `${agentId} has not raised a hand`);
    }
    this.log.append('agent:ping_resolved', { councilAgentId: agentId, resolution: 'dismissed' });
  }

  /* ----------------------------------------------------- Head of Council */

  /**
   * Asks the Head of Council a question in the private chat. Accepted whenever the session is
   * open (also mid-round); one question at a time. Resolves when the Head has replied; the
   * reply, and anything the Head did on the floor meanwhile, are events.
   */
  askHead(text: string): Promise<void> {
    if (!COMMAND_RULES.askHead.includes(this.statusValue)) {
      throw new SessionCommandError(
        'INVALID_STATE',
        `${this.headName} cannot be asked while the session is ${this.statusValue.replace('_', ' ')}`,
      );
    }
    const question = text.trim();
    if (question.length === 0)
      throw new SessionCommandError('EMPTY_MESSAGE', 'The message is empty');
    if (this.view.head.working) {
      throw new SessionCommandError(
        'HEAD_BUSY',
        `${this.headName} is still working on your last question`,
      );
    }
    const chat = this.view.head.chat;
    const questionId = this.nextMessageId();
    this.log.append('head:asked', { messageId: questionId, text: question });
    this.log.append('head:working', { working: true });
    const brain = this.engine.head ?? DEMO_HEAD;

    const run = async () => {
      let draft: HeadReplyDraft;
      try {
        // Links in the question are read first, so the Head (and later the members) can use them.
        await this.readLinks(question, questionId);
        const view = this.view;
        draft = await brain.turn(
          {
            index: this.index,
            view,
            headName: this.headName,
            ...(this.council.head?.instructions
              ? { instructions: this.council.head.instructions }
              : {}),
            ...(headModelOf(this.council) ? { model: headModelOf(this.council)! } : {}),
            question,
            chat,
            signal: this.abort.signal,
          },
          this.headTools(),
        );
      } catch (error) {
        if (this.abort.signal.aborted) return;
        draft = {
          text: `Sorry, I couldn't finish that: ${errorMessage(error)}`,
          citations: [],
          kind: 'answer',
        };
      }
      if (this.view.closed !== null) return;
      const known = this.view.messageIndex;
      const sources = new Set(this.view.sources.map((s) => s.sourceId));
      const citations = [...new Set(draft.citations)]
        .filter((id) => Object.hasOwn(known, id) || sources.has(id))
        .slice(0, MAX_HEAD_CITATIONS);
      const reply = draft.text.trim() || 'I have nothing to add.';
      this.log.append('head:replied', {
        messageId: this.nextMessageId(),
        replyTo: questionId,
        text: reply.length > MAX_HEAD_REPLY ? `${reply.slice(0, MAX_HEAD_REPLY - 1)}…` : reply,
        citations,
        kind: draft.kind,
      });
      this.log.append('head:working', { working: false });
    };
    // Never rejects: a failure of the Head is a reply, and closing the session ends it.
    const task = run().catch(() => undefined);
    this.headTask = task;
    return task;
  }

  private headTools(): HeadTools {
    return {
      digest: () => sessionDigest(this.index, this.view, this.headName),
      readMessages: (request) => readMessages(this.index, this.view, this.headName, request),
      summary: () => headSummary(this.index, this.view),
      askMembers: (audience, question) => this.headAsks(audience, question),
      act: (action, agentId) => this.headActs(action, agentId),
    };
  }

  /** Why the floor is not open to the Head, or null when it is. */
  private floorClosedReason(): string | null {
    switch (this.statusValue) {
      case 'awaiting_user':
        return null;
      case 'idle':
      case 'running':
        return 'The opening round is still running; members can be addressed once it ends.';
      case 'busy':
        return 'Members are still answering; try again when they have finished.';
      case 'closed':
        return 'The session has ended.';
    }
  }

  /** The Head puts a question to members in the transcript and collects their answers. */
  private async headAsks(audience: HeadAudience, question: string): Promise<HeadToolResult> {
    const closed = this.floorClosedReason();
    if (closed) return { ok: false, observation: closed };
    const text = question.trim().slice(0, 4000);
    if (text.length === 0) return { ok: false, observation: 'The question is empty.' };
    const ids = audience === 'all' ? [...this.index.agentIds] : [...new Set(audience)];
    const unknown = ids.filter((id) => !this.index.agent(id));
    if (unknown.length > 0 || ids.length === 0) {
      return {
        ok: false,
        observation: `Unknown member(s): ${unknown.join(', ') || 'none named'}.`,
      };
    }

    const directiveId = this.nextMessageId();
    this.log.append('head:directed', { messageId: directiveId, text, targetAgentIds: ids });
    this.statusValue = 'busy';
    this.log.append('session:exchange', { state: 'started' });
    const target = this.view.spotlightAgentId;
    const answered: string[] = [];
    const lines: string[] = [];
    // Like a user message: the members' answers run as the session's task (close() awaits it).
    await this.track(async () => {
      for (const agentId of ids) {
        const turn = await this.speakTurn({
          agentId,
          turnKind: agentId === target ? 'spotlight_reply' : 'invited',
          isSpotlightDiscussion: target !== null,
          inReplyToMessageId: directiveId,
          produce: (repairFeedback) =>
            this.engine.draftReply(
              this.engineSession(),
              {
                agentId,
                findings: this.findings(agentId),
                trigger: { kind: 'user', text, from: this.headName },
                history: awarenessLines(this.index, this.view),
                ...(repairFeedback ? { repairFeedback } : {}),
              },
              { signal: this.abort.signal },
            ),
        });
        if (turn) {
          answered.push(turn.messageId);
          if (agentId === target) await this.raiseHands(target, turn, new Set(ids));
        } else {
          lines.push(`${this.agentName(agentId)} could not answer.`);
        }
      }
      this.settleExchange();
    });
    this.rethrowIfAborted();
    for (const id of answered) {
      const i = this.view.messageIndex[id];
      const entry = i === undefined ? undefined : this.view.transcript[i];
      const line = entry ? describeEntry(this.index, entry, this.headName, 2000) : null;
      if (line) lines.unshift(line);
    }
    return {
      ok: true,
      observation: lines.length > 0 ? lines.join('\n') : 'Nobody answered.',
      citations: answered,
    };
  }

  /** A floor action the Head takes for the user: recorded as `head:acted`, then performed. */
  private async headActs(action: HeadAction, agentId: AgentId | null): Promise<HeadToolResult> {
    const fail = (observation: string): HeadToolResult => ({ ok: false, observation });
    const done = (observation: string, citations: string[] = []): HeadToolResult => ({
      ok: true,
      observation,
      citations,
    });
    const allowed = (command: SessionCommand) => COMMAND_RULES[command].includes(this.statusValue);
    const acted = (note: string) =>
      this.log.append('head:acted', { action, councilAgentId: agentId, note });
    const name = agentId ? this.agentName(agentId) : '';
    if (agentId !== null && !this.index.agent(agentId)) return fail(`Unknown member "${agentId}".`);

    switch (action) {
      case 'spotlight': {
        if (agentId === null) return fail('Name the member for the 1-on-1.');
        if (!allowed('spotlight')) return fail(this.floorClosedReason() ?? 'Not possible now.');
        if (this.view.spotlightAgentId === agentId)
          return done(`Already in a 1-on-1 with ${name}.`);
        acted(`Started a 1-on-1 with ${name}`);
        this.spotlight(agentId);
        return done(`Started a 1-on-1 with ${name}. The user's messages now go to ${name} first.`);
      }
      case 'end_spotlight': {
        if (!allowed('spotlight')) return fail(this.floorClosedReason() ?? 'Not possible now.');
        const current = this.view.spotlightAgentId;
        if (current === null) return done('There is no 1-on-1 to end.');
        acted(`Ended the 1-on-1 with ${this.agentName(current)}`);
        this.spotlight(null);
        return done('Ended the 1-on-1; the whole council has the floor again.');
      }
      case 'invite': {
        if (agentId === null) return fail('Name the member to invite.');
        if (!allowed('invite')) return fail(this.floorClosedReason() ?? 'Not possible now.');
        if (!this.view.agents[agentId]?.pendingPing) return fail(`${name} has not raised a hand.`);
        const before = this.view.transcript.length;
        acted(`Invited ${name} to speak`);
        await this.invite(agentId);
        this.rethrowIfAborted();
        const said = this.view.transcript
          .slice(before)
          .filter((e) => e.kind === 'agent' && e.agentId === agentId);
        const lines = said.flatMap((e) => describeEntry(this.index, e, this.headName, 2000) ?? []);
        return done(
          lines.length > 0 ? lines.join('\n') : `${name} had nothing to add.`,
          said.flatMap((e) => (e.kind === 'agent' ? [e.messageId] : [])),
        );
      }
      case 'dismiss': {
        if (agentId === null) return fail('Name the member whose hand to lower.');
        if (!allowed('dismissPing')) return fail(this.floorClosedReason() ?? 'Not possible now.');
        if (!this.view.agents[agentId]?.pendingPing) return fail(`${name} has not raised a hand.`);
        acted(`Lowered ${name}'s raised hand`);
        this.dismissPing(agentId);
        return done(`Lowered ${name}'s hand.`);
      }
      case 'pause':
      case 'resume': {
        if (!allowed('pacing')) return fail('The session has ended.');
        const pause = action === 'pause';
        if (this.gate.pacing.paused === pause) {
          return done(pause ? 'The session is already paused.' : 'The session is not paused.');
        }
        acted(pause ? 'Paused the session' : 'Resumed the session');
        this.setPacing({ paused: pause });
        return done(pause ? 'Paused: nothing more is said until it resumes.' : 'Resumed.');
      }
    }
  }

  /** Cancels in-flight work and completes the session. Idempotent. */
  async close(): Promise<void> {
    if (this.statusValue === 'closed') return;
    this.guard('close');
    const wasStarted = this.started;
    this.statusValue = 'closed';
    this.abort.abort(new SessionCommandError('INVALID_STATE', 'Session closed'));
    await this.settled();
    if (wasStarted && this.view.closed === null) this.log.append('session:completed', {});
  }

  /* --------------------------------------------------------------- round */

  private async runRound(): Promise<void> {
    this.started = true;
    const headModel =
      this.engine.head?.kind === 'llm'
        ? (headModelOf(this.council) ?? this.models.councilModel)
        : undefined;
    this.log.append('session:started', {
      mode: this.mode,
      prompt: this.prompt,
      council: this.council,
      seed: this.seed,
      provider: {
        kind: this.engine.kind,
        ...this.models,
        ...(headModel && headModel !== this.models.councilModel ? { headModel } : {}),
        ...(this.webSearch !== 'off' ? { webSearch: this.webSearch } : {}),
      },
    });
    if (webSearchModeOf(this.council) !== 'off' && this.webSearch === 'off') {
      this.reportRecoverable(
        'Web search is on for this council, but this session’s model provider cannot search the web, so the council works without it.',
        'WEB_SEARCH_UNAVAILABLE',
      );
    }
    const pacing = this.gate.pacing;
    if (pacing.speed !== 1 || pacing.paused) this.log.append('session:pacing', pacing);

    // Dispatch is the state a session starts in, so it is announced without waiting for a beat:
    // every Step on a paused session then produces a visible change.
    this.log.append('session:phase', { phase: 'dispatch' });
    // The prompt's links are read before anyone works, so every agent starts from them.
    await this.readLinks(this.prompt, null);
    await this.phase('subagents');
    await this.runSubAgents();

    await this.phase('round');
    const positions = this.mode === 'goal' ? [] : await this.runPositions();
    const steps = this.mode === 'goal' ? await this.runPlanContributions() : [];

    if (this.mode === 'debate') {
      await this.phase('cross_exam');
      await this.runCrossExamination(positions);
    }
    if (this.mode === 'goal') {
      await this.phase('linking');
      await this.runLinking(steps);
    }

    await this.phase('synthesis');
    this.log.append('summary:synthesized', { summary: buildSummary(this.index, this.view) });
    await this.phase('awaiting_user');
  }

  private async phase(phase: SessionPhase): Promise<void> {
    await this.gate.beat(this.abort.signal);
    this.log.append('session:phase', { phase });
  }

  /**
   * All squads work in parallel (bounded), but results are presented one beat at a time
   * through a serial queue, so pausing and stepping behave predictably.
   */
  private async runSubAgents(): Promise<void> {
    const tasks = this.council.agents.flatMap((agent) =>
      agent.subAgents.map((sub) => ({ agent, sub })),
    );
    for (const { agent, sub } of tasks) {
      this.log.append('subagent:working', {
        councilAgentId: agent.id,
        subAgentId: sub.id,
        taskSummary: `${sub.name}: ${sub.task}`,
      });
    }

    let presentation = Promise.resolve();
    await mapWithConcurrency(tasks, this.limits.subAgentConcurrency, async ({ agent, sub }) => {
      await this.gate.whenRunnable(this.abort.signal);
      let finding: SubAgentFinding;
      try {
        finding = await this.engine.runSubAgent(
          this.engineSession(),
          { agentId: agent.id, subAgentId: sub.id, taskSummary: sub.task },
          { signal: this.abort.signal },
        );
      } catch (error) {
        this.rethrowIfAborted();
        this.failedSubAgents.add(sub.id);
        finding = {
          findingSummary: `No report: ${errorMessage(error)}`.slice(0, 800),
          severity: 'info',
        };
      }
      presentation = presentation.then(async () => {
        await this.gate.beat(this.abort.signal);
        const sourceIds = this.addSubAgentPages(agent.id, sub.id, finding);
        this.log.append('subagent:completed', {
          councilAgentId: agent.id,
          subAgentId: sub.id,
          findingSummary: finding.findingSummary,
          severity: finding.severity,
          ...(sourceIds.length > 0 ? { sourceIds } : {}),
        });
        await this.gate.delay(this.timing.subAgentDelayMs, this.abort.signal);
      });
      await presentation;
    });
  }

  private async runPositions(): Promise<PriorClaim[][]> {
    const turns = await this.speakInOrder(
      this.council.agents.map((agent) => ({
        agentId: agent.id,
        turnKind: 'position' as const,
        isSpotlightDiscussion: false,
        produce: (repairFeedback: string | undefined) =>
          this.engine.draftPosition(
            this.engineSession(),
            {
              agentId: agent.id,
              findings: this.findings(agent.id),
              ...(repairFeedback ? { repairFeedback } : {}),
            },
            { signal: this.abort.signal },
          ),
      })),
    );
    return turns.flatMap((turn, i) => {
      if (!turn) return [];
      const agentId = this.council.agents[i]!.id;
      return [turn.result.claims.map((claim) => ({ agentId, messageId: turn.messageId, claim }))];
    });
  }

  /**
   * Mode C: picks challenges only from the gate's candidates (PLAN §2.3), one per message
   * and at most one per challenger, up to `maxChallenges`. Each challenge gets a defense.
   */
  private async runCrossExamination(positions: readonly PriorClaim[][]): Promise<void> {
    const challengers = new Set<AgentId>();
    let count = 0;
    for (const message of positions) {
      if (count >= this.limits.maxChallenges || message.length === 0) break;
      const first = message[0]!;
      const candidate = challengeCandidates(this.index, {
        agentId: first.agentId,
        claims: message.map((m) => m.claim),
      }).find((c) => !challengers.has(c.challengerId));
      if (!candidate) continue;
      const target = message[candidate.claimIndex]!;
      challengers.add(candidate.challengerId);
      count += 1;

      await this.gate.beat(this.abort.signal);
      this.log.append('crossexam:challenge', {
        challengerId: candidate.challengerId,
        targetAgentId: target.agentId,
        targetMessageId: target.messageId,
        intersectingTag: candidate.intersectingTag,
      });

      const challenge = await this.speakTurn({
        agentId: candidate.challengerId,
        turnKind: 'challenge',
        isSpotlightDiscussion: false,
        inReplyToMessageId: target.messageId,
        produce: (repairFeedback) =>
          this.engine.draftChallenge(
            this.engineSession(),
            {
              agentId: candidate.challengerId,
              findings: this.findings(candidate.challengerId),
              target,
              ...(repairFeedback ? { repairFeedback } : {}),
            },
            { signal: this.abort.signal },
          ),
      });
      const challengeClaim = challenge?.result.claims[0];
      if (!challenge || !challengeClaim) continue;

      const challengePrior: PriorClaim = {
        agentId: candidate.challengerId,
        messageId: challenge.messageId,
        claim: challengeClaim,
      };
      await this.speakTurn({
        agentId: target.agentId,
        turnKind: 'defense',
        isSpotlightDiscussion: false,
        inReplyToMessageId: challenge.messageId,
        produce: (repairFeedback) =>
          this.engine.draftDefense(
            this.engineSession(),
            {
              agentId: target.agentId,
              findings: this.findings(target.agentId),
              original: target,
              challenge: challengePrior,
              ...(repairFeedback ? { repairFeedback } : {}),
            },
            { signal: this.abort.signal },
          ),
      });
    }
  }

  /** Goal mode: each agent speaks its own lane of the plan; out-of-lane steps are dropped. */
  private async runPlanContributions(): Promise<PlanStep[]> {
    type StepDrafts = Awaited<ReturnType<CouncilEngine['draftPlanSteps']>>;
    const drafted = new Map<AgentId, StepDrafts>();
    const turns = await this.speakInOrder(
      this.council.agents.map((agent) => ({
        agentId: agent.id,
        turnKind: 'plan_contribution' as const,
        isSpotlightDiscussion: false,
        produce: async (repairFeedback: string | undefined) => {
          const drafts = await this.engine.draftPlanSteps(
            this.engineSession(),
            {
              agentId: agent.id,
              findings: this.findings(agent.id),
              ...(repairFeedback ? { repairFeedback } : {}),
            },
            { signal: this.abort.signal },
          );
          drafted.set(agent.id, drafts); // the last attempt is the one the guardrail judged
          return {
            claims: drafts.map((d) => ({
              text: `${d.title.trim()}. Done when: ${d.acceptanceCriteria.join('; ')}.`,
              scopeTag: d.scopeTag,
              citationsToSubAgents: d.citationsToSubAgents,
            })),
            deferrals: [],
          };
        },
      })),
    );

    const steps: PlanStep[] = [];
    this.council.agents.forEach((agent, agentIndex) => {
      const turn = turns[agentIndex];
      if (!turn) return;
      const accepted = (drafted.get(agent.id) ?? []).filter(
        (_, i) => !turn.droppedClaimIndexes.has(i),
      );
      accepted.forEach((draft, i) => {
        const claim = turn.result.claims[i]!;
        steps.push({
          id: stepId(agent.id, agentIndex, i),
          ownerAgentId: agent.id,
          title: draft.title.trim().slice(0, 160),
          scopeTag: claim.scopeTag,
          acceptanceCriteria:
            draft.acceptanceCriteria.length > 0
              ? draft.acceptanceCriteria.map((c) => c.slice(0, 240))
              : [`${agent.roleTitle} confirms completion`],
          dependsOn: [],
          citationsToSubAgents: claim.citationsToSubAgents,
        });
      });
    });
    return steps;
  }

  /** PLAN §2.7 pass 2: each agent adds edges from its own steps only; then the builder stitches. */
  private async runLinking(steps: PlanStep[]): Promise<void> {
    const refs: StepRef[] = steps.map(({ id, ownerAgentId, title, scopeTag }) => ({
      id,
      ownerAgentId,
      title,
      scopeTag,
    }));
    const linked = new Map(steps.map((s) => [s.id, s]));

    for (const agent of this.council.agents) {
      const own = refs.filter((r) => r.ownerAgentId === agent.id);
      if (own.length === 0) continue;
      await this.gate.beat(this.abort.signal);
      await this.gate.whenRunnable(this.abort.signal);
      try {
        const links = await this.engine.linkPlanSteps(
          this.engineSession(),
          {
            agentId: agent.id,
            ownSteps: own,
            otherSteps: refs.filter((r) => r.ownerAgentId !== agent.id),
          },
          { signal: this.abort.signal },
        );
        for (const link of links) {
          const step = linked.get(link.stepId);
          if (step?.ownerAgentId !== agent.id) continue; // edges only from the agent's own steps
          linked.set(step.id, {
            ...step,
            dependsOn: [...new Set([...step.dependsOn, ...link.dependsOn])],
          });
        }
      } catch (error) {
        this.rethrowIfAborted();
        this.reportRecoverable(`${agent.name} could not link plan steps: ${errorMessage(error)}`);
      }
    }
    const plan = buildExecutionPlan(this.index, this.prompt, [...linked.values()]);
    this.log.append('plan:synthesized', { plan });
  }

  /* -------------------------------------------------------------- turns */

  /** One speaking turn: beat, draft, then present. Used where turns depend on each other. */
  private async speakTurn(spec: TurnSpec): Promise<TurnResult | null> {
    await this.gate.beat(this.abort.signal);
    return this.presentTurn(spec, await this.draftTurn(spec));
  }

  /**
   * Independent turns (positions, plan contributions): every draft starts at once, bounded by
   * `draftConcurrency`, and the turns are then spoken strictly in council order, one beat
   * each. With tens of agents this turns N sequential LLM round-trips into N / concurrency,
   * while the transcript and event log stay exactly as if drafted one by one.
   */
  private async speakInOrder(specs: readonly TurnSpec[]): Promise<(TurnResult | null)[]> {
    const limit = createLimiter(this.limits.draftConcurrency);
    const drafts = specs.map((spec) => limit(() => this.draftTurn(spec)));
    // Drafts not yet awaited must not surface as unhandled rejections if the session closes.
    for (const draft of drafts) draft.catch(() => undefined);

    const turns: (TurnResult | null)[] = [];
    for (const [i, spec] of specs.entries()) {
      await this.gate.beat(this.abort.signal);
      turns.push(await this.presentTurn(spec, await drafts[i]!));
    }
    return turns;
  }

  /**
   * Asks the engine for a draft and validates it, retrying with guardrail feedback up to
   * `engine.repairAttempts` times. Emits no events, so it can run ahead of presentation.
   */
  private async draftTurn(spec: TurnSpec): Promise<DraftOutcome> {
    const available = new Set(this.findings(spec.agentId).map((f) => f.subAgentId));
    const earlier: GuardrailResult[] = [];
    // Pages found on any attempt stay citable: a repair does not search again.
    const found = new Map<string, FoundPage>();
    let feedback: string | undefined;
    for (let attempt = 0; ; attempt += 1) {
      await this.gate.whenRunnable(this.abort.signal);
      let draft: AgentDraft;
      try {
        const produced = await spec.produce(feedback);
        for (const [url, page] of pagesByUrl(produced.foundPages)) {
          if (!found.has(url)) found.set(url, page);
        }
        draft = resolveSourceRefs(produced, this.visibleSources(spec.agentId), found);
      } catch (error) {
        this.rethrowIfAborted();
        return {
          ok: false,
          error: `${this.agentName(spec.agentId)} could not respond: ${errorMessage(error)}`,
        };
      }
      const result = enforceScope(this.index, spec.agentId, draft, {
        availableCitations: available,
        maxClaims: this.limits.maxClaimsPerTurn,
        citableSources: new Set([...this.citableSources(spec.agentId), ...found.keys()]),
      });
      if (result.clean || attempt >= this.engine.repairAttempts) {
        const dropped = new Set(
          result.violations.flatMap((v) =>
            v.action === 'dropped' && v.claimIndex !== undefined ? [v.claimIndex] : [],
          ),
        );
        return { ok: true, result, earlier, dropped, found };
      }
      earlier.push(result);
      // A repair does not search again, so it is given the pages this turn's search found.
      const pages = [...found.values()];
      feedback = [
        formatViolationsForRepair(this.index, spec.agentId, result.violations),
        ...(pages.length > 0 ? [foundPagesNote(pages)] : []),
      ].join('\n\n');
    }
  }

  /**
   * Streams exactly what was validated: audit events for scope violations, word-by-word
   * tokens, the final message, deferrals. A failed draft becomes a recoverable error event.
   */
  private async presentTurn(spec: TurnSpec, outcome: DraftOutcome): Promise<TurnResult | null> {
    if (!outcome.ok) {
      this.reportRecoverable(outcome.error);
      return null;
    }
    const { earlier, dropped } = outcome;
    // Found pages the turn cites become sources before it is spoken, so its citations resolve.
    const result = this.addMemberPages(spec.agentId, outcome.result, outcome.found);
    const messageId = this.nextMessageId();
    this.log.append('agent:speaking_start', {
      councilAgentId: spec.agentId,
      messageId,
      turnKind: spec.turnKind,
      isSpotlightDiscussion: spec.isSpotlightDiscussion,
      ...(spec.inReplyToMessageId ? { inReplyToMessageId: spec.inReplyToMessageId } : {}),
    });

    for (const attempt of earlier) {
      for (const v of attempt.violations) {
        this.log.append('agent:scope_violation', {
          councilAgentId: spec.agentId,
          messageId,
          attemptedTag: (v.attemptedTag ?? '').slice(0, 64),
          action: 'repaired',
          detail: `Retried after: ${v.detail}`.slice(0, 400),
        });
      }
    }
    for (const v of result.violations) {
      this.log.append('agent:scope_violation', {
        councilAgentId: spec.agentId,
        messageId,
        attemptedTag: (v.attemptedTag ?? '').slice(0, 64),
        action: v.action,
        detail: v.detail.slice(0, 400),
      });
    }

    const deferralLines = result.deferrals.map((d) =>
      formatDeferralLine(this.agentName(d.toAgentId), d.topic),
    );
    const spoken =
      [...result.claims.map((c) => c.text), ...deferralLines].join(' ') ||
      'I have nothing to add within my scope.';
    for (const delta of speechChunks(spoken)) {
      await this.gate.delay(this.timing.tokenDelayMs, this.abort.signal);
      this.log.append('agent:token', { councilAgentId: spec.agentId, messageId, delta });
    }
    this.log.append(
      'agent:message',
      buildAgentMessagePayload(spec.agentId, messageId, result.claims, spoken),
    );
    for (const d of result.deferrals) {
      this.log.append('agent:deferral', {
        councilAgentId: spec.agentId,
        messageId,
        topic: d.topic,
        toAgentId: d.toAgentId,
      });
    }
    this.log.append('agent:speaking_end', { councilAgentId: spec.agentId, messageId });
    await this.gate.delay(this.timing.turnGapMs, this.abort.signal);
    return { messageId, result, droppedClaimIndexes: dropped };
  }

  /**
   * Mode B bystanders: tier-1 detection on the spotlighted agent's reply, then tier-2 review
   * by the engine when it offers one. If the review fails, tier-1 candidates stand: a
   * missed hand-raise is worse than an extra one the user can dismiss.
   */
  private async raiseHands(
    speakerId: AgentId,
    turn: TurnResult,
    responders: ReadonlySet<AgentId>,
  ): Promise<void> {
    const suppress = new Set(responders);
    for (const id of this.index.agentIds) if (this.view.agents[id]?.pendingPing) suppress.add(id);
    const candidates = detectDomainPings({
      index: this.index,
      speakerId,
      messageId: turn.messageId,
      claims: turn.result.claims,
      suppress,
    });
    let pings = candidates;
    if (candidates.length > 0 && this.engine.confirmPings) {
      await this.gate.whenRunnable(this.abort.signal);
      try {
        pings = await this.engine.confirmPings(
          this.engineSession(),
          {
            speakerId,
            claims: turn.result.claims.map((claim) => ({
              agentId: speakerId,
              messageId: turn.messageId,
              claim,
            })),
            candidates,
          },
          { signal: this.abort.signal },
        );
      } catch (error) {
        this.rethrowIfAborted();
        this.reportRecoverable(
          `Hand-raise review failed; using keyword matches: ${errorMessage(error)}`,
        );
      }
    }
    // Only listeners tier 1 proposed may raise a hand; the review can drop or reword, never add.
    const allowed = new Set(candidates.map((c) => c.councilAgentId));
    for (const ping of pings)
      if (allowed.has(ping.councilAgentId)) this.log.append('agent:domain_ping', ping);
  }

  /* ------------------------------------------------------------ helpers */

  private guard(command: SessionCommand): void {
    if (!COMMAND_RULES[command].includes(this.statusValue)) {
      throw new SessionCommandError(
        'INVALID_STATE',
        `Cannot ${command} while the session is ${this.statusValue.replace('_', ' ')}`,
      );
    }
  }

  private requireAgent(agentId: AgentId): void {
    if (!this.index.agent(agentId))
      throw new SessionCommandError('UNKNOWN_AGENT', `Unknown agent "${agentId}"`);
  }

  /** Runs a flow, turning unexpected failures into a fatal error event instead of a crash. */
  private track(flow: () => Promise<void>): Promise<void> {
    const run = flow().catch((error: unknown) => {
      if (this.abort.signal.aborted) return;
      if (this.started) {
        this.log.append('session:error', {
          code: 'ORCHESTRATOR_ERROR',
          message: errorMessage(error).slice(0, 1000),
          recoverable: false,
        });
      }
      this.statusValue = 'closed';
    });
    this.task = run;
    return run;
  }

  private reportRecoverable(message: string, code = 'ENGINE_ERROR'): void {
    this.log.append('session:error', {
      code,
      message: message.slice(0, 1000),
      recoverable: true,
    });
  }

  private rethrowIfAborted(): void {
    if (this.abort.signal.aborted) throw this.abort.signal.reason;
  }

  private engineSession(): EngineSession {
    return {
      index: this.index,
      prompt: this.prompt,
      mode: this.mode,
      seed: this.seed,
      sources: this.view.sources,
      webSearch: this.webSearch,
    };
  }

  /* ------------------------------------------------------------ sources */

  /**
   * Reads the links in a user's text (the prompt, a floor message, a question to the Head)
   * and records each as a source. Links already read are skipped; at most
   * MAX_LINKS_PER_MESSAGE per text and MAX_LINKS_PER_SESSION per session are read, and the
   * user is told about the rest. Reads run in parallel; sources are added in link order.
   */
  private async readLinks(text: string, messageId: string | null): Promise<void> {
    const reader = this.linkReader;
    if (!reader) return;
    const fresh = extractLinks(text).filter((url) => !this.linksSeen.has(url));
    if (fresh.length === 0) return;
    const room = Math.max(0, MAX_LINKS_PER_SESSION - this.linksSeen.size);
    const chosen = fresh.slice(0, Math.min(MAX_LINKS_PER_MESSAGE, room));
    if (chosen.length < fresh.length) {
      const skipped = fresh.length - chosen.length;
      this.reportRecoverable(
        `${skipped} link${skipped === 1 ? ' was' : 's were'} not read: a message can have ${MAX_LINKS_PER_MESSAGE} links read and a session ${MAX_LINKS_PER_SESSION}.`,
        'LINKS_SKIPPED',
      );
    }
    if (chosen.length === 0) return;
    // Claimed before reading, so the same link sent again meanwhile is not read twice.
    for (const url of chosen) this.linksSeen.add(url);
    const reads = chosen.map((url) => [url, reader.read(url, this.abort.signal)] as const);
    for (const [, read] of reads) read.catch(() => undefined); // awaited in order below
    for (const [url, read] of reads) {
      const result = await read;
      this.rethrowIfAborted();
      this.log.append('source:added', {
        sourceId: this.nextSourceId(),
        url,
        title: result.status === 'read' ? result.title : '',
        text: result.status === 'read' ? result.text : '',
        origin: 'link',
        status: result.status,
        ...(result.status === 'failed' ? { error: result.error } : {}),
        messageId,
        foundBy: null,
      });
    }
  }

  /** Sources a member may cite now: those it can see that were read. */
  private citableSources(agentId: AgentId): Set<SourceId> {
    return new Set(
      this.visibleSources(agentId)
        .filter((s) => s.status === 'read')
        .map((s) => s.sourceId),
    );
  }

  private visibleSources(agentId: AgentId): SourceView[] {
    return this.view.sources.filter((s) => canSeeSource(s, agentId));
  }

  /**
   * Records a found page as a source of `agentId`'s, unless the member can already see a
   * source with that URL, and returns the id either way.
   */
  private addFoundPage(
    agentId: AgentId,
    subAgentId: SubAgentId | null,
    url: string,
    page: FoundPage,
  ): SourceId {
    const known = knownSource(this.visibleSources(agentId), url);
    if (known) return known.sourceId;
    const sourceId = this.nextSourceId();
    this.log.append('source:added', {
      sourceId,
      ...foundPageSource(url, page),
      foundBy: { councilAgentId: agentId, subAgentId },
    });
    return sourceId;
  }

  /**
   * Every page a sub-agent's search found becomes a source its member can read; the finding
   * names the ones it cites (or all of them, when it cites none it found).
   */
  private addSubAgentPages(
    agentId: AgentId,
    subAgentId: SubAgentId,
    finding: SubAgentFinding,
  ): SourceId[] {
    const pages = pagesByUrl(finding.foundPages);
    if (pages.size === 0) return [];
    const ids = new Map<string, SourceId>();
    for (const [url, page] of pages)
      ids.set(url, this.addFoundPage(agentId, subAgentId, url, page));
    const cited = (finding.citedUrls ?? []).flatMap((ref) => {
      const url = normalizeUrl(ref);
      const id = url ? ids.get(url) : undefined;
      return id ? [id] : [];
    });
    return [...new Set(cited.length > 0 ? cited : ids.values())].slice(0, 10);
  }

  /** Turns the found-page URLs a validated turn cites into source ids, adding the sources. */
  private addMemberPages(
    agentId: AgentId,
    result: GuardrailResult,
    found: ReadonlyMap<string, FoundPage>,
  ): GuardrailResult {
    if (found.size === 0) return result;
    const ids = new Map<string, SourceId>();
    const idOf = (ref: string): SourceId => {
      const page = found.get(ref);
      if (!page) return ref;
      let id = ids.get(ref);
      if (!id) {
        id = this.addFoundPage(agentId, null, ref, page);
        ids.set(ref, id);
      }
      return id;
    };
    const claims = result.claims.map((claim) =>
      claim.citationsToSources
        ? { ...claim, citationsToSources: [...new Set(claim.citationsToSources.map(idOf))] }
        : claim,
    );
    return { ...result, claims };
  }

  private nextSourceId(): SourceId {
    this.sourceCounter += 1;
    return `src-${this.sourceCounter}`;
  }

  private findings(agentId: AgentId) {
    return findingsFor(this.view, agentId, this.failedSubAgents);
  }

  private agentName(agentId: AgentId): string {
    return this.index.agent(agentId)?.name ?? agentId;
  }

  private agentEntry(messageId: string): AgentEntry | undefined {
    const i = this.view.messageIndex[messageId];
    const entry = i === undefined ? undefined : this.view.transcript[i];
    return entry?.kind === 'agent' ? entry : undefined;
  }

  private nextMessageId(): string {
    this.messageCounter += 1;
    return `msg-${this.messageCounter}`;
  }
}

/** `<agent>-s<n>`, falling back to `a<index>-s<n>` when the agent id is too long for a step id. */
function stepId(agentId: AgentId, agentIndex: number, stepIndex: number): string {
  const id = `${agentId}-s${stepIndex + 1}`;
  return id.length <= 48 ? id : `a${agentIndex + 1}-s${stepIndex + 1}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
