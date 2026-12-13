import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { reduceEvents, type CouncilEvent, type SessionView } from '@aether/shared';
import { canSeeCouncil, canSeeSession } from '../../auth/access.js';
import { ApiError } from '../../common/api-error.js';
import { CLOCK, SERVER_CONFIG } from '../../common/tokens.js';
import type { ServerConfig } from '../../config.js';
import type { Clock } from '../../orchestrator/clock.js';
import {
  CouncilSession,
  DEFAULT_TIMING,
  type SessionStatus,
} from '../../orchestrator/council-session.js';
import { CouncilsRepository } from '../../persistence/councils-repository.js';
import { EventPersister } from '../../persistence/event-persister.js';
import type { StoredSessionStatus } from '../../persistence/schema.js';
import { SessionsRepository, type SessionRecord } from '../../persistence/sessions-repository.js';
import { WebLinkReader, type LinkReader } from '../../web/link-reader.js';
import { LlmAccessService } from '../llm-access/llm-access.service.js';
import type { CreateSessionBody, PacingBody } from './sessions.dto.js';

/** Status as the API reports it: live statuses, or the stored one for sessions no longer in memory. */
export type ApiSessionStatus = SessionStatus | StoredSessionStatus;

export interface SessionDetail {
  session: SessionRecord;
  status: ApiSessionStatus;
  live: boolean;
  view: SessionView | null;
  /** Whether the links in this session's messages are read: started signed in, reading on. */
  readsLinks: boolean;
}

/** Where a stream reads from: a live session (memory + subscription) or the stored log. */
export interface EventSource {
  readonly live: boolean;
  replay: readonly CouncilEvent[];
  subscribe?: (listener: (event: CouncilEvent) => void) => () => void;
}

interface LiveSession {
  session: CouncilSession;
  /** Owning account, or null for a guest session (see auth/access.ts). */
  ownerId: string | null;
  persister: EventPersister;
  lastActivity: number;
}

const SWEEP_INTERVAL_MS = 60_000;

/**
 * Registry of live sessions. Owns their lifecycle (create, commands, idle close), wires
 * every event into write-behind persistence, and serves stored sessions read-only after
 * they leave memory or the process restarts.
 */
@Injectable()
export class SessionsService
  implements OnModuleInit, BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger(SessionsService.name);
  private readonly live = new Map<string, LiveSession>();
  private readonly openStreams = new Set<() => void>();
  private sweepTimer: NodeJS.Timeout | null = null;
  /** Reads users' links; null when the operator turned link reading off. */
  private readonly linkReader: LinkReader | null;

  constructor(
    @Inject(SERVER_CONFIG) private readonly config: ServerConfig,
    private readonly llmAccess: LlmAccessService,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly councils: CouncilsRepository,
    private readonly sessions: SessionsRepository,
  ) {
    this.linkReader = config.web.linkReading
      ? new WebLinkReader({ allowPrivate: config.web.allowPrivate })
      : null;
  }

  async onModuleInit(): Promise<void> {
    const interrupted = await this.sessions.markInterrupted();
    if (interrupted > 0)
      this.logger.warn(`Marked ${interrupted} session(s) from a previous run as interrupted`);
    this.sweepTimer = setInterval(() => void this.closeIdle(), SWEEP_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  /**
   * Ends open SSE streams before Nest closes the HTTP server; hijacked responses would
   * otherwise keep their sockets open and block shutdown indefinitely.
   */
  beforeApplicationShutdown(): void {
    for (const finish of [...this.openStreams]) finish();
    this.openStreams.clear();
  }

  /** Registers a stream's finisher for shutdown; returns the unregister function. */
  trackStream(finish: () => void): () => void {
    this.openStreams.add(finish);
    return () => this.openStreams.delete(finish);
  }

  /** Persists what is buffered and marks still-live sessions as interrupted. */
  async onApplicationShutdown(): Promise<void> {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const [id, entry] of this.live) {
      await entry.persister.flush().catch(() => undefined);
      await this.sessions.setStatus(id, 'interrupted').catch(() => undefined);
    }
    this.live.clear();
  }

  /**
   * Starts a session for `userId` (null = a guest). Guests may run templates only, and
   * always on the offline demo engine; signed-in users get the engine their model access
   * allows (their own OpenRouter key, the platform's, or the demo). See LlmAccessService.
   */
  async create(body: CreateSessionBody, userId: string | null): Promise<SessionDetail> {
    const council = await this.councils.get(body.councilId);
    if (!council || !canSeeCouncil(council, userId))
      throw ApiError.notFound('COUNCIL_NOT_FOUND', `No council "${body.councilId}"`);

    const engine = await this.llmAccess.engineFor(userId, {
      agentCount: council.config.agents.length,
      subAgentCount: council.config.agents.reduce((n, a) => n + a.subAgents.length, 0),
    });
    const scale = this.config.timingScale;
    const session = new CouncilSession({
      council: council.config,
      mode: body.mode,
      prompt: body.prompt,
      engine,
      // Guests' links stay text: an anonymous visitor must not be able to make the server fetch.
      ...(userId !== null && this.linkReader ? { linkReader: this.linkReader } : {}),
      sessionId: randomUUID(),
      ...(body.seed !== undefined ? { seed: body.seed } : {}),
      ...(body.pacing ? { pacing: body.pacing } : {}),
      clock: this.clock,
      limits: {
        draftConcurrency: this.config.concurrency.council,
        subAgentConcurrency: this.config.concurrency.subAgents,
      },
      timing: {
        tokenDelayMs: DEFAULT_TIMING.tokenDelayMs * scale,
        subAgentDelayMs: DEFAULT_TIMING.subAgentDelayMs * scale,
        turnGapMs: DEFAULT_TIMING.turnGapMs * scale,
      },
    });

    const record = await this.sessions.create({
      id: session.id,
      councilId: council.id,
      councilName: council.name,
      mode: session.mode,
      prompt: session.prompt,
      seed: session.seed,
      providerKind: engine.kind,
      ownerId: userId,
    });

    const persister = new EventPersister(session.id, this.sessions, {
      onError: (error) =>
        this.logger.error(`Persisting session ${session.id} failed`, error as Error),
    });
    session.subscribe((event) => {
      persister.enqueue(event);
      // A fatal error ends the session on its own: release it like a close, once the
      // orchestrator has finished appending.
      if (event.type === 'session:error' && !event.payload.recoverable) {
        void Promise.resolve().then(() => this.release(session.id));
      }
    });
    this.live.set(session.id, { session, ownerId: userId, persister, lastActivity: Date.now() });

    void session.start().then(() => persister.flush().catch(() => undefined));
    return {
      session: record,
      status: session.status,
      live: true,
      view: session.view,
      readsLinks: this.readsLinks(record),
    };
  }

  /** Mirrors `create`: a session gets a link reader only when a signed-in user started it. */
  private readsLinks(record: SessionRecord): boolean {
    return record.ownerId !== null && this.linkReader !== null;
  }

  /** The user's own sessions; guests have none listed (theirs are reachable by link). */
  async list(userId: string | null, limit = 50): Promise<(SessionRecord & { live: boolean })[]> {
    if (userId === null) return [];
    const records = await this.sessions.listRecent(userId, limit);
    return records.map((r) => ({ ...r, live: this.live.has(r.id) }));
  }

  async detail(id: string, userId: string | null): Promise<SessionDetail> {
    const record = await this.requireRecord(id, userId);
    const entry = this.live.get(id);
    if (entry)
      return {
        session: record,
        status: entry.session.status,
        live: true,
        view: entry.session.view,
        readsLinks: this.readsLinks(record),
      };
    const view = reduceEvents(await this.sessions.eventsSince(id));
    return {
      session: record,
      status: record.status,
      live: false,
      view,
      readsLinks: this.readsLinks(record),
    };
  }

  /** The live session for a command; 409 when the session exists but is no longer live. */
  async command(id: string, userId: string | null): Promise<CouncilSession> {
    const entry = this.liveEntry(id, userId);
    // A session that has just ended (closed, or failed fatally) may still be in memory until
    // it is released; it is no more continuable than one already evicted.
    if (entry && entry.session.status !== 'closed') {
      entry.lastActivity = Date.now();
      return entry.session;
    }
    if (!entry) await this.requireRecord(id, userId);
    throw ApiError.conflict(
      'SESSION_NOT_LIVE',
      'This session has ended; it can be viewed and exported but not continued',
    );
  }

  async setPacing(id: string, body: PacingBody, userId: string | null): Promise<void> {
    const session = await this.command(id, userId);
    if (body.speed !== undefined || body.paused !== undefined) {
      session.setPacing({
        ...(body.speed !== undefined ? { speed: body.speed } : {}),
        ...(body.paused !== undefined ? { paused: body.paused } : {}),
      });
    }
    if (body.step) session.step();
  }

  /** Runs a session flow in the background; failures are already events, so only log here. */
  runInBackground(id: string, flow: Promise<void>): void {
    flow.catch((error: unknown) => this.logger.error(`Session ${id} flow failed`, error as Error));
  }

  /** Closes a session the user can see. */
  async close(id: string, userId: string | null): Promise<void> {
    if (!this.liveEntry(id, userId)) {
      await this.requireRecord(id, userId);
      return;
    }
    await this.release(id);
  }

  /** Ends a live session and drops it from memory (no access check: internal callers). */
  private async release(id: string): Promise<void> {
    const entry = this.live.get(id);
    if (!entry) return;
    try {
      await entry.session.close();
      await entry.persister.flush();
    } catch (error) {
      // The persister has already logged the write failure. Keeping the session in memory
      // would not repair the stored log, and every later close would fail the same way.
      this.logger.error(`Session ${id} closed, but its event log is incomplete`, error as Error);
    } finally {
      this.live.delete(id);
    }
  }

  async openEventSource(id: string, afterSeq: number, userId: string | null): Promise<EventSource> {
    const entry = this.liveEntry(id, userId);
    if (entry) {
      entry.lastActivity = Date.now();
      return {
        live: entry.session.status !== 'closed',
        replay: entry.session.events(afterSeq),
        subscribe: (listener) => entry.session.subscribe(listener),
      };
    }
    await this.requireRecord(id, userId);
    return { live: false, replay: await this.sessions.eventsSince(id, afterSeq) };
  }

  /** Inputs for the exporters, from memory when live, else from the stored log. */
  async exportSource(
    id: string,
    userId: string | null,
  ): Promise<{
    record: SessionRecord;
    status: ApiSessionStatus;
    view: SessionView;
    events: readonly CouncilEvent[];
  }> {
    const record = await this.requireRecord(id, userId);
    const entry = this.live.get(id);
    const events = entry ? entry.session.events() : await this.sessions.eventsSince(id);
    const view = reduceEvents(events);
    if (!view) throw ApiError.conflict('SESSION_EMPTY', 'This session has no events yet');
    return { record, status: entry ? entry.session.status : record.status, view, events };
  }

  /** Whether the session is held live in memory (its commands still work). */
  isLive(id: string): boolean {
    return this.live.has(id);
  }

  /** Test hook: number of sessions held in memory. */
  get liveCount(): number {
    return this.live.size;
  }

  private async closeIdle(): Promise<void> {
    const cutoff = Date.now() - this.config.sessionIdleTimeoutMs;
    for (const [id, entry] of this.live) {
      const busy = entry.session.status === 'running' || entry.session.status === 'busy';
      if (!busy && entry.lastActivity < cutoff) {
        this.logger.log(`Closing idle session ${id}`);
        await this.release(id).catch((error: unknown) =>
          this.logger.error(`Closing ${id} failed`, error as Error),
        );
      }
    }
  }

  /** The live entry when it exists and the user may see it; others' sessions do not exist. */
  private liveEntry(id: string, userId: string | null): LiveSession | undefined {
    const entry = this.live.get(id);
    return entry && canSeeSession(entry, userId) ? entry : undefined;
  }

  /** The stored session, or 404 when it does not exist or belongs to someone else. */
  private async requireRecord(id: string, userId: string | null): Promise<SessionRecord> {
    const record = await this.sessions.get(id);
    if (!record || !canSeeSession(record, userId))
      throw ApiError.notFound('SESSION_NOT_FOUND', `No session "${id}"`);
    return record;
  }
}
