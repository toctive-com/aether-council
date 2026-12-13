import {
  applyEvent,
  findPresetCouncil,
  reduceEvents,
  type CouncilConfig,
  type SessionView,
} from '@aether/shared';
import { createEventFactory } from '@aether/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MAX_SEAT_R,
  MIN_SEAT_R,
  VIEW_WIDTH,
  agentInitials,
  describeHead,
  describeSeat,
  hallGeometry,
  hallAgentsFromView,
  headCaptionShift,
  idleHallAgent,
  phaseLabel,
  truncate,
  wrapLabel,
} from './hall-state';

const council = findPresetCouncil('strategy-council') as CouncilConfig;

function startedView() {
  const f = createEventFactory();
  const view = reduceEvents([
    f.emit('session:started', {
      mode: 'problem',
      prompt: 'Should we migrate to event sourcing?',
      council,
      seed: 7,
      provider: { kind: 'mock' },
    }),
  ]) as SessionView;
  return { f, view };
}

describe('hallAgentsFromView', () => {
  it('returns every council agent idle with its idle squad at session start', () => {
    const { view } = startedView();
    const hall = hallAgentsFromView(view);
    expect(Object.keys(hall)).toEqual(council.agents.map((a) => a.id));
    for (const agent of council.agents) {
      expect(hall[agent.id]!.status).toBe('idle');
      expect(hall[agent.id]!.pendingPing).toBeNull();
      expect(hall[agent.id]!.subAgents.map((s) => s.id)).toEqual(agent.subAgents.map((s) => s.id));
      expect(hall[agent.id]!.subAgents.every((s) => s.status === 'idle')).toBe(true);
    }
  });

  it('marks an agent with a working sub-agent as consulting and keeps config order', () => {
    const { f, view } = startedView();
    const next = applyEvent(
      view,
      f.emit('subagent:working', {
        councilAgentId: 'security',
        subAgentId: 'access-data-guard',
        taskSummary: 'Check who can read the event store',
      }),
    );
    const hall = hallAgentsFromView(next);
    expect(hall.security!.status).toBe('consulting');
    expect(hall.security!.subAgents.map((s) => [s.id, s.status])).toEqual([
      ['threat-modeler', 'idle'],
      ['access-data-guard', 'working'],
      ['compliance-policy-checker', 'idle'],
    ]);
    expect(hall.architecture!.status).toBe('idle');
  });

  it('reports done sub-agents with their finding severity', () => {
    const { f, view } = startedView();
    const next = [
      f.emit('subagent:working', {
        councilAgentId: 'security',
        subAgentId: 'threat-modeler',
        taskSummary: 'Model threats',
      }),
      f.emit('subagent:completed', {
        councilAgentId: 'security',
        subAgentId: 'threat-modeler',
        findingSummary: 'Replay attacks on the event log',
        severity: 'critical',
      }),
    ].reduce(applyEvent, view);
    const sub = hallAgentsFromView(next).security!.subAgents[0]!;
    expect(sub).toMatchObject({ status: 'done', severity: 'critical' });
    expect(hallAgentsFromView(next).security!.status).toBe('idle');
  });

  it('derives speaking, listening and flagged while someone holds the floor', () => {
    const { f, view } = startedView();
    const next = [
      f.emit('session:phase', { phase: 'round' }),
      f.emit('agent:speaking_start', {
        councilAgentId: 'architecture',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit('agent:domain_ping', {
        councilAgentId: 'security',
        reasonInScope: 'The event log stores personal data unencrypted',
        scopeTag: 'sec.data-privacy',
        severity: 'notable',
        triggeredByAgentId: 'architecture',
        triggeringMessageId: 'm1',
      }),
    ].reduce(applyEvent, view);
    const hall = hallAgentsFromView(next);
    expect(hall.architecture!.status).toBe('speaking');
    expect(hall.security!.status).toBe('flagged');
    expect(hall.security!.pendingPing).toMatchObject({
      reasonInScope: 'The event log stores personal data unencrypted',
      triggeredByAgentId: 'architecture',
    });
    for (const id of ['product', 'execution', 'economics', 'contrarian']) {
      expect(hall[id]!.status).toBe('listening');
    }
  });

  it('makes everyone else listen to a spotlighted agent', () => {
    const { f, view } = startedView();
    const next = applyEvent(view, f.emit('spotlight:changed', { councilAgentId: 'economics' }));
    const hall = hallAgentsFromView(next);
    expect(hall.economics!.status).toBe('idle');
    expect(hall.product!.status).toBe('listening');
  });
});

describe('hall helpers', () => {
  it('builds idle preview state from the config', () => {
    const agent = council.agents[0]!;
    const state = idleHallAgent(agent);
    expect(state.status).toBe('idle');
    expect(state.subAgents).toHaveLength(agent.subAgents.length);
    expect(state.subAgents.every((s) => s.status === 'idle' && s.severity === null)).toBe(true);
  });

  it.each([
    ['Security & Risk', 'SR'],
    ['Architecture & Systems', 'AS'],
    ["Devil's Advocate", 'DA'],
    ['Contrarian', 'CO'],
    ['  ux   research lab ', 'UR'],
    ['&', '?'],
  ])('initials of %j are %j', (name, initials) => {
    expect(agentInitials(name)).toBe(initials);
  });

  it('truncates with an ellipsis only when needed', () => {
    expect(truncate('Short', 10)).toBe('Short');
    expect(truncate('Compliance & Policy Checker', 12)).toBe('Compliance…');
  });

  it('wraps long names onto two lines, keeping "&" with the preceding word', () => {
    expect(wrapLabel("Devil's Advocate", 16, 2)).toEqual(["Devil's Advocate"]);
    expect(wrapLabel('Execution & Delivery', 16, 2)).toEqual(['Execution &', 'Delivery']);
    expect(wrapLabel('Architecture & Systems', 16, 2)).toEqual(['Architecture &', 'Systems']);
    expect(wrapLabel('One Two Three Four Five Six Seven Eight', 10, 2)).toEqual([
      'One Two',
      'Three Four…',
    ]);
    expect(wrapLabel('Supercalifragilistic', 8, 2)).toEqual(['Supercali…']);
  });

  it('labels phases and the preview', () => {
    expect(phaseLabel(null)).toBe('Preview');
    expect(phaseLabel('subagents')).toBe('Sub-agents working');
    expect(phaseLabel('cross_exam')).toBe('Cross-examination');
    expect(phaseLabel('awaiting_user')).toBe('Awaiting you');
  });

  it('describes a seat for assistive tech', () => {
    const security = council.agents.find((a) => a.id === 'security')!;
    const base = idleHallAgent(security);
    const state = {
      ...base,
      status: 'speaking' as const,
      subAgents: base.subAgents.map((s, i) => (i === 1 ? { ...s, status: 'working' as const } : s)),
    };
    expect(describeSeat(security, state)).toBe(
      'Security & Risk, Security Officer — speaking; 3 sub-agents, 1 working',
    );
  });
});

describe('describeHead', () => {
  it('names the head and says when it is working', () => {
    expect(describeHead({ name: 'Head of Council', active: false })).toBe('Head of Council');
    expect(describeHead({ name: 'Chief of Staff', active: true })).toBe(
      'Chief of Staff (Head of Council) · working',
    );
  });
});

describe('hallGeometry', () => {
  const counts = [2, 6, 8, 9, 12, 16, 24, 40, 64];

  it('keeps a single arc for up to 8 agents with full-size seats and captions', () => {
    for (const n of [2, 6, 8]) {
      const g = hallGeometry(n);
      expect(g.tiers).toBe(1);
      expect(g.showCaptions).toBe(true);
      expect(g.dims.seatR).toBe(MAX_SEAT_R);
    }
  });

  it('switches to an amphitheater with initials-only seats beyond 8 agents', () => {
    expect(hallGeometry(9)).toMatchObject({ tiers: 2, showCaptions: false });
    expect(hallGeometry(64)).toMatchObject({ tiers: 5, showCaptions: false });
  });

  it('shrinks seats with density but keeps them tappable', () => {
    const radii = counts.map((n) => hallGeometry(n).dims.seatR);
    for (let i = 1; i < radii.length; i += 1) expect(radii[i]!).toBeLessThanOrEqual(radii[i - 1]!);
    expect(radii.at(-1)!).toBeGreaterThanOrEqual(MIN_SEAT_R);
    // ≥ 24 CSS px across when the 1000-unit hall is drawn ~1000 px wide (1280 px screens)
    expect(hallGeometry(64).dims.seatR * 2).toBeGreaterThanOrEqual(24);
  });

  it.each(counts)('fits %i seats and their orbs inside the viewBox without overlaps', (n) => {
    const g = hallGeometry(n);
    const reach = g.dims.orbitPx + g.dims.orbR;
    expect(g.seats).toHaveLength(n);
    expect(g.view.w).toBe(VIEW_WIDTH);
    for (const s of g.seats) {
      expect(Math.abs(s.px) + reach).toBeLessThanOrEqual(VIEW_WIDTH / 2);
      expect(s.py - reach).toBeGreaterThanOrEqual(g.view.y);
      expect(s.py + reach).toBeLessThanOrEqual(g.view.y + g.view.h);
    }
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const a = g.seats[i]!;
        const b = g.seats[j]!;
        expect(Math.hypot(a.px - b.px, a.py - b.py)).toBeGreaterThanOrEqual(2 * g.dims.selectR);
      }
    }
    // the inner row clears the dais
    const inner = Math.min(...g.seats.map((s) => Math.hypot(s.px, s.py)));
    expect(inner - g.dims.focusR).toBeGreaterThan(g.dims.daisR + 26);
  });

  it.each(counts)('keeps the Head medallion and its name clear of %i seats', (n) => {
    const g = hallGeometry(n, true);
    const plain = hallGeometry(n);
    expect(plain.head).toBeNull();
    expect(g.head).not.toBeNull();
    const { y, r } = g.head!;
    // on the dais rim, on the user's side
    expect(y).toBe(g.dims.daisR + 26);
    // room reserved below for the name: the hall is taller, never narrower
    expect(g.view.h).toBeGreaterThanOrEqual(plain.view.h);
    // the shifted phase caption (compact baseline) still clears the YOU arc as it did before
    const phaseBaseline = g.dims.daisR + headCaptionShift(true) + 100;
    expect(g.youY - 54 - phaseBaseline).toBeGreaterThanOrEqual(18);
    for (const s of g.seats) {
      expect(Math.hypot(s.px, s.py - y)).toBeGreaterThan(r + g.dims.focusR + 8);
      // the name line (up to ~28 chars at compact size, ±180 units wide) stays clear
      const nameTop = y + r;
      const nameBottom = y + r + 30;
      const clearSideways = Math.abs(s.px) - g.dims.focusR > 180;
      const clearVertically = s.py + g.dims.focusR < nameTop || s.py - g.dims.focusR > nameBottom;
      expect(clearSideways || clearVertically).toBe(true);
    }
  });

  it('rejects councils beyond the seat limit', () => {
    expect(() => hallGeometry(65)).toThrow(RangeError);
  });
});
