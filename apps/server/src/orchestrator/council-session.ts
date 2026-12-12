import { randomUUID } from 'node:crypto';
import {
  CouncilConfigSchema,
  buildAgentMessagePayload,
  challengeCandidates,
  formatDeferralLine,
  indexCouncil,
  parseMentions,
  type AgentEntry,
  type AgentId,
  type CouncilConfig,
  type CouncilEvent,
  type CouncilIndex,
  type PlanStep,
  type SessionMode,
  type SessionPhase,
  type SessionView,
  type TurnKind,
} from '@aether/shared';
import { awarenessLines, findingsFor } from '../agents/awareness.js';
import {
  enforceScope,
  formatViolationsForRepair,
  type AgentDraft,
  type GuardrailResult,
} from '../agents/scope-guardrail.js';
import type { CouncilEngine, EngineSession, PriorClaim, StepRef } from '../engine/types.js';
import { BeatGate, type Pacing } from './beat-gate.js';
import { systemClock, type Clock } from './clock.js';
import { createLimiter, mapWithConcurrency } from './concurrency.js';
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
  'start' | 'spotlight' | 'message' | 'invite' | 'dismissPing' | 'pacing' | 'close';

/** Which commands each status accepts. The single source of truth for 409 responses. */
export const COMMAND_RULES: Readonly<Record<SessionCommand, readonly SessionStatus[]>> = {
  start: ['idle'],
  spotlight: ['awaiting_user'],
  message: ['awaiting_user'],
  invite: ['awaiting_user'],
  dismissPing: ['awaiting_user', 'busy'],
  pacing: ['idle', 'running', 'awaiting_user', 'busy'],
  close: ['idle', 'running', 'awaiting_user', 'busy'],
};

export type SessionCommandErrorCode =
  'INVALID_STATE' | 'UNKNOWN_AGENT' | 'NO_PENDING_PING' | 'EMPTY_MESSAGE';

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

interface TurnSpec {
  agentId: AgentId;
  turnKind: TurnKind;
  isSpotlightDiscussion: boolean;
  inReplyToMessageId?: string;
  produce: (repairFeedback: string | undefined) => Promise<AgentDraft>;
}

/** A validated draft waiting to be spoken, or the reason the engine could not produce one. */
type DraftOutcome =
  | {
      ok: true;
      result: GuardrailResult;
      earlier: readonly GuardrailResult[];
      dropped: ReadonlySet<number>;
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
  private messageCounter = 0;
  private started = false;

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

  /** Resolves when the current round or reply finishes (never rejects). */
  async settled(): Promise<void> {
    await this.task?.catch(() => undefined);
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
    this.log.append('user:message', {
      messageId: this.nextMessageId(),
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
    this.log.append('session:started', {
      mode: this.mode,
      prompt: this.prompt,
      council: this.council,
      seed: this.seed,
      provider: { kind: this.engine.kind, ...this.models },
    });
    const pacing = this.gate.pacing;
    if (pacing.speed !== 1 || pacing.paused) this.log.append('session:pacing', pacing);

    // Dispatch is the state a session starts in, so it is announced without waiting for a beat:
    // every Step on a paused session then produces a visible change.
    this.log.append('session:phase', { phase: 'dispatch' });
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
      let finding: { findingSummary: string; severity: 'info' | 'notable' | 'critical' };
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
        this.log.append('subagent:completed', {
          councilAgentId: agent.id,
          subAgentId: sub.id,
          ...finding,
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
    let feedback: string | undefined;
    for (let attempt = 0; ; attempt += 1) {
      await this.gate.whenRunnable(this.abort.signal);
      let draft: AgentDraft;
      try {
        draft = await spec.produce(feedback);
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
      });
      if (result.clean || attempt >= this.engine.repairAttempts) {
        const dropped = new Set(
          result.violations.flatMap((v) =>
            v.action === 'dropped' && v.claimIndex !== undefined ? [v.claimIndex] : [],
          ),
        );
        return { ok: true, result, earlier, dropped };
      }
      earlier.push(result);
      feedback = formatViolationsForRepair(this.index, spec.agentId, result.violations);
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
    const { result, earlier, dropped } = outcome;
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

  private reportRecoverable(message: string): void {
    this.log.append('session:error', {
      code: 'ENGINE_ERROR',
      message: message.slice(0, 1000),
      recoverable: true,
    });
  }

  private rethrowIfAborted(): void {
    if (this.abort.signal.aborted) throw this.abort.signal.reason;
  }

  private engineSession(): EngineSession {
    return { index: this.index, prompt: this.prompt, mode: this.mode, seed: this.seed };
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
