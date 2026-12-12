import {
  CouncilConfigSchema,
  PRESET_COUNCILS,
  SESSION_MODES,
  findPresetCouncil,
  type CouncilConfig,
  type CouncilEvent,
  type EventOfType,
} from '@aether/shared';
import { describe, expect, it, vi } from 'vitest';
import type { AgentDraft } from '../agents/scope-guardrail.js';
import type { CouncilEngine } from '../engine/types.js';
import { MockCouncilEngine } from '../mock/mock-engine.js';
import { createInstantClock } from './clock.js';
import { createLimiter } from './concurrency.js';
import { CouncilSession } from './council-session.js';

const ZERO = { tokenDelayMs: 0, subAgentDelayMs: 0, turnGapMs: 0 };
const ofType = <T extends CouncilEvent['type']>(events: readonly CouncilEvent[], type: T) =>
  events.filter((e): e is EventOfType<T> => e.type === type);

/** A valid council of `n` distinct agents built from the strategy preset's shapes. */
function largeCouncil(n: number): CouncilConfig {
  const base = findPresetCouncil('strategy-council')!.agents[0]!;
  return CouncilConfigSchema.parse({
    schemaVersion: 1,
    id: 'large',
    name: 'Large Council',
    description: 'Tens of members.',
    agents: Array.from({ length: n }, (_, i) => ({
      ...base,
      id: `member-${i}`,
      name: `Member ${i}`,
      color: '#5b9dff',
      scope: {
        summary: `Lane ${i}`,
        in: [{ tag: `m${i}.main`, label: `Lane ${i}`, signals: [`lane${i}`] }],
        out: [],
      },
      watches: [],
      subAgents: [0, 1].map((k) => ({
        id: `m${i}-sub-${k}`,
        name: `Sub ${k}`,
        task: 'Check it.',
        kind: 'check' as const,
        scopeTags: [`m${i}.main`],
      })),
    })),
  });
}

describe('createLimiter', () => {
  it('runs at most `max` tasks at once and passes results through', async () => {
    const limit = createLimiter(2);
    let active = 0;
    let peak = 0;
    const results = await Promise.all(
      [30, 10, 20, 5].map((ms, i) =>
        limit(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, ms));
          active -= 1;
          return i;
        }),
      ),
    );
    expect(results).toEqual([0, 1, 2, 3]);
    expect(peak).toBe(2);
    await expect(limit(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(() => createLimiter(0)).toThrow(RangeError);
  });
});

describe('parallel drafting', () => {
  it('drafts positions concurrently (bounded) but speaks them in council order', async () => {
    const council = findPresetCouncil('strategy-council')!;
    const mock = new MockCouncilEngine({ slipRate: 0 });
    const pending: { agentId: string; resolve: () => void }[] = [];
    let inFlight = 0;
    let peak = 0;
    const engine: CouncilEngine = Object.assign(Object.create(mock) as CouncilEngine, {
      draftPosition: async (
        ...args: Parameters<CouncilEngine['draftPosition']>
      ): Promise<AgentDraft> => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise<void>((resolve) => pending.push({ agentId: args[1].agentId, resolve }));
        inFlight -= 1;
        return mock.draftPosition(...args);
      },
    });

    const session = new CouncilSession({
      council,
      mode: 'problem',
      prompt: 'Rebuild checkout?',
      engine,
      seed: 3,
      clock: createInstantClock(),
      timing: ZERO,
      limits: { draftConcurrency: 3 },
    });
    const done = session.start();
    await vi.waitFor(() => expect(pending).toHaveLength(3));
    expect(peak).toBe(3);

    // Finish drafts in reverse order: presentation must still follow council order.
    while (pending.length > 0 || inFlight > 0) {
      await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0));
      pending.pop()!.resolve();
      await new Promise((r) => setImmediate(r));
    }
    await done;
    const speakers = ofType(session.events(), 'agent:speaking_start').map(
      (e) => e.payload.councilAgentId,
    );
    expect(speakers).toEqual(council.agents.map((a) => a.id));
    expect(peak).toBe(3);
  });

  it('runs a full round for a 64-member council', async () => {
    const council = largeCouncil(64);
    const session = new CouncilSession({
      council,
      mode: 'goal',
      prompt: 'Ship the platform migration',
      engine: new MockCouncilEngine({ slipRate: 0 }),
      seed: 1,
      clock: createInstantClock(),
      timing: ZERO,
    });
    await session.start();
    const events = session.events();
    expect(ofType(events, 'subagent:completed')).toHaveLength(128);
    expect(ofType(events, 'agent:speaking_start')).toHaveLength(64);
    expect(session.view.plan!.lanes).toHaveLength(64);
    expect(session.view.anomalies).toEqual([]);
    expect(session.status).toBe('awaiting_user');
  });

  it('closing mid-round leaves no unhandled rejections from drafts still queued', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const council = largeCouncil(20);
      const mock = new MockCouncilEngine();
      const engine: CouncilEngine = Object.assign(Object.create(mock) as CouncilEngine, {
        draftPosition: (...args: Parameters<CouncilEngine['draftPosition']>) =>
          new Promise<AgentDraft>((resolve, reject) => {
            args[2]?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
            setTimeout(() => resolve(mock.draftPosition(...args)), 50);
          }),
      });
      const session = new CouncilSession({
        council,
        mode: 'problem',
        prompt: 'p',
        engine,
        seed: 1,
        clock: createInstantClock(),
        timing: ZERO,
        limits: { draftConcurrency: 2 },
      });
      const done = session.start();
      await vi.waitFor(() => expect(session.view.phase).toBe('round'));
      await session.close();
      await done;
      await new Promise((r) => setTimeout(r, 100));
      expect(unhandled).not.toHaveBeenCalled();
      expect(session.view.closed).toBe('completed');
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

describe('parallel drafting is invisible in the event log', () => {
  async function eventLog(
    council: CouncilConfig,
    mode: (typeof SESSION_MODES)[number],
    draftConcurrency: number,
    slipRate?: number,
  ): Promise<string> {
    const session = new CouncilSession({
      council,
      mode,
      prompt: 'Ship the platform migration without downtime before the launch date',
      sessionId: 'equivalence',
      engine: new MockCouncilEngine(slipRate === undefined ? {} : { slipRate }),
      seed: 7,
      clock: createInstantClock(),
      timing: ZERO,
      limits: { draftConcurrency },
    });
    await session.start();
    return JSON.stringify(session.events());
  }

  const cases = [...PRESET_COUNCILS, largeCouncil(64)].flatMap((council) =>
    SESSION_MODES.map((mode) => [council.id, mode, council] as const),
  );

  it.each(cases)(
    '%s / %s: drafting 8 or 64 at once logs exactly what one at a time does',
    async (_id, mode, council) => {
      const sequential = await eventLog(council, mode, 1);
      expect(await eventLog(council, mode, 8)).toBe(sequential);
      expect(await eventLog(council, mode, 64)).toBe(sequential);
    },
  );

  it('holds when drafts need scope repairs', async () => {
    const council = findPresetCouncil('strategy-council')!;
    const sequential = await eventLog(council, 'debate', 1, 0.5);
    expect(sequential).toContain('agent:scope_violation');
    expect(await eventLog(council, 'debate', 8, 0.5)).toBe(sequential);
  });
});
