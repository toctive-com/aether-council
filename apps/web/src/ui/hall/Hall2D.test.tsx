import {
  CouncilConfigSchema,
  findPresetCouncil,
  type AgentId,
  type CouncilAgent,
  type CouncilConfig,
} from '@aether/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Hall2D, type Hall2DProps } from './Hall2D';
import { idleHallAgent, type HallAgentState } from './hall-state';

const strategy = findPresetCouncil('strategy-council') as CouncilConfig;

/** A valid council of `n` agents shaped like the preset's first agent, with unique ids and tags. */
function councilOf(n: number): CouncilConfig {
  const base = strategy.agents[0]!;
  const agents: CouncilAgent[] = Array.from({ length: n }, (_, i) => ({
    ...base,
    id: `member-${i}`,
    name: `Member ${i} Delegate`,
    roleTitle: `Role ${i}`,
    scope: {
      summary: `Owns concern number ${i}.`,
      in: [{ tag: `t${i}.main`, label: `Concern ${i}`, signals: [`concern${i}`] }],
      out: [],
    },
    watches: [],
    subAgents: base.subAgents.map((sub, j) => ({
      ...sub,
      id: `member-${i}-sub-${j}`,
      scopeTags: [`t${i}.main`],
    })),
  }));
  return CouncilConfigSchema.parse({ ...strategy, id: `council-of-${n}`, agents });
}

function renderHall(overrides: Partial<Hall2DProps> = {}) {
  const onSelectAgent = vi.fn<(id: AgentId | null) => void>();
  const props: Hall2DProps = {
    council: strategy,
    agents: {},
    mode: 'problem',
    phase: null,
    activeSpeakerId: null,
    spotlightAgentId: null,
    selectedAgentId: null,
    onSelectAgent,
    ...overrides,
  };
  const utils = render(<Hall2D {...props} />);
  return { ...utils, onSelectAgent, props };
}

const seat = (id: string) => {
  const el = document.querySelector<SVGGElement>(`[data-agent-id="${id}"][role="button"]`);
  if (!el) throw new Error(`no seat for ${id}`);
  return el;
};

/** A live-session snapshot: architecture speaks, security raised a hand, product consults. */
function liveAgents(): Record<AgentId, HallAgentState> {
  const out: Record<AgentId, HallAgentState> = {};
  for (const agent of strategy.agents)
    out[agent.id] = { ...idleHallAgent(agent), status: 'listening' };
  out.architecture = { ...out.architecture!, status: 'speaking' };
  const product = out.product!;
  out.product = {
    ...product,
    status: 'consulting',
    subAgents: product.subAgents.map((s, i) =>
      i === 0
        ? { ...s, status: 'working', taskSummary: 'Walk the journey' }
        : i === 1
          ? { ...s, status: 'done', findingSummary: 'Edge case', severity: 'critical' }
          : s,
    ),
  };
  out.security = {
    ...out.security!,
    status: 'flagged',
    pendingPing: {
      reasonInScope: 'Personal data would sit unencrypted in the log',
      scopeTag: 'sec.data-privacy',
      severity: 'notable',
      triggeredByAgentId: 'architecture',
      triggeringMessageId: 'm1',
      seq: 4,
    },
  };
  return out;
}

describe('Hall2D', () => {
  it('renders one seat per agent for the strategy preset', () => {
    renderHall();
    expect(screen.getByTestId('hall-2d')).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(6);
    for (const agent of strategy.agents) expect(seat(agent.id)).toBeTruthy();
  });

  it('shows full names under seats on a single arc', () => {
    renderHall();
    expect(screen.getByTestId('hall-2d').dataset.tiers).toBe('1');
    expect(screen.getAllByTestId('seat-caption')).toHaveLength(6);
    expect(screen.getByText('Security & Risk')).toBeTruthy();
    expect(screen.queryByTestId('name-callout')).toBeNull();
  });

  it.each([
    [12, 2],
    [24, 3],
    [64, 5],
  ])('seats %i agents on a %i-row amphitheater', (n, rows) => {
    renderHall({ council: councilOf(n) });
    expect(screen.getAllByRole('button')).toHaveLength(n);
    expect(screen.getByTestId('hall-2d').dataset.tiers).toBe(String(rows));
    expect(screen.getAllByTestId('row-arc')).toHaveLength(rows);
    // the user's place stays at the bottom: no seat sits behind the user
    expect(screen.getByText('YOU')).toBeTruthy();
  });

  it('shows initials only at 64 agents, with names for the speaker and the selected agent', () => {
    const council = councilOf(64);
    renderHall({
      council,
      phase: 'round',
      activeSpeakerId: 'member-10',
      selectedAgentId: 'member-63',
    });
    expect(screen.queryAllByTestId('seat-caption')).toHaveLength(0);
    expect(screen.queryByText('Member 5 Delegate')).toBeNull();
    const callouts = screen.getAllByTestId('name-callout');
    expect(callouts.map((c) => c.getAttribute('data-agent-id'))).toEqual([
      'member-10',
      'member-63',
    ]);
    expect(callouts.map((c) => c.textContent)).toEqual([
      'Member 10 Delegate',
      'Member 63 Delegate',
    ]);
    expect(seat('member-5').textContent).toBe('M5');
  });

  it('moves focus between seats with the arrow, Home and End keys', async () => {
    const user = userEvent.setup();
    renderHall({ council: councilOf(24) });
    await user.tab();
    expect(document.activeElement).toBe(seat('member-0'));
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(document.activeElement).toBe(seat('member-2'));
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(seat('member-1'));
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(seat('member-23'));
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(seat('member-0'));
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(seat('member-23'));
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(seat('member-0'));
    await user.tab();
    expect(document.activeElement).toBe(seat('member-1'));
  });

  it('renders all seats idle with idle sub-agents in preview mode', () => {
    renderHall();
    expect(screen.getByTestId('hall-phase').textContent).toBe('Preview');
    expect(screen.getByTestId('hall-2d').dataset.phase).toBe('preview');
    for (const agent of strategy.agents) {
      const el = seat(agent.id);
      expect(el.dataset.status).toBe('idle');
      const orbs = el.querySelectorAll<SVGGElement>('[data-testid="sub-agent-orb"]');
      expect(orbs).toHaveLength(agent.subAgents.length);
      orbs.forEach((o) => expect(o.dataset.status).toBe('idle'));
    }
    expect(screen.queryByTestId('hall-beam')).toBeNull();
  });

  it('reflects live state in data-status, orbs, badges, beams and facing notches', () => {
    renderHall({ agents: liveAgents(), phase: 'round', activeSpeakerId: 'architecture' });
    expect(screen.getByTestId('hall-phase').textContent).toBe('Council round');
    expect(seat('architecture').dataset.status).toBe('speaking');
    expect(seat('security').dataset.status).toBe('flagged');
    expect(seat('product').dataset.status).toBe('consulting');
    expect(seat('economics').dataset.status).toBe('listening');

    expect(
      within(seat('security') as unknown as HTMLElement).getByTestId('hand-badge'),
    ).toBeTruthy();
    const productOrbs = seat('product').querySelectorAll<SVGGElement>(
      '[data-testid="sub-agent-orb"]',
    );
    expect([...productOrbs].map((o) => o.dataset.status)).toEqual(['working', 'done', 'idle']);
    expect(seat('product').querySelector('[data-severity="critical"]')).not.toBeNull();
    expect(seat('product').querySelectorAll('[data-testid="work-arc"]')).toHaveLength(1);

    expect(screen.getAllByTestId('hall-beam')).toHaveLength(1);
    expect(seat('economics').querySelector('[data-testid="facing-notch"]')).not.toBeNull();
    expect(seat('architecture').querySelector('[data-testid="facing-notch"]')).toBeNull();
  });

  it('draws a beam to the spotlighted agent when nobody speaks', () => {
    renderHall({ phase: 'spotlight', spotlightAgentId: 'economics' });
    expect(screen.getByTestId('hall-phase').textContent).toBe('Spotlight');
    expect(screen.getAllByTestId('hall-beam')).toHaveLength(1);
  });

  it.each([
    ['problem', 'Problem'],
    ['debate', 'Debate'],
    ['goal', 'Goal'],
  ] as const)('shapes the topic core for %s mode', (mode, label) => {
    renderHall({ mode, phase: 'subagents' });
    expect(screen.getByTestId('hall-core').dataset.mode).toBe(mode);
    expect(screen.getByText(label.toUpperCase())).toBeTruthy();
    expect(screen.getByText('Sub-agents working')).toBeTruthy();
  });

  it('puts status into each seat aria-label', () => {
    renderHall({ agents: liveAgents(), phase: 'round', activeSpeakerId: 'architecture' });
    expect(seat('architecture').getAttribute('aria-label')).toBe(
      'Architecture & Systems, Systems Architect — speaking; 3 sub-agents',
    );
    expect(seat('product').getAttribute('aria-label')).toBe(
      'Product & Scope, Product Lead — consulting sub-agents; 3 sub-agents, 1 working, 1 done',
    );
    expect(seat('security').getAttribute('aria-label')).toContain('hand raised');
    expect(
      screen.getByRole('button', { name: /Security & Risk, Security Officer — hand raised/ }),
    ).toBeTruthy();
  });

  it('names a seat by its monogram first when captions are hidden (label in name)', () => {
    renderHall({ council: councilOf(12) });
    const first = seat('member-0');
    expect(first.dataset.captioned).toBeUndefined();
    expect(first.getAttribute('aria-label')).toMatch(/^M0, Member 0 Delegate, Role 0 — /);
  });

  it('keeps the caption-first name when the caption is shown', () => {
    renderHall();
    expect(seat('product').dataset.captioned).toBe('true');
    expect(seat('product').getAttribute('aria-label')).toMatch(/^Product & Scope, Product Lead/);
  });

  it('selects with Enter and Space and deselects an already selected seat', async () => {
    const user = userEvent.setup();
    const { onSelectAgent, rerender, props } = renderHall();
    await user.tab();
    expect(document.activeElement).toBe(seat('architecture'));
    await user.keyboard('{Enter}');
    expect(onSelectAgent).toHaveBeenLastCalledWith('architecture');

    await user.tab();
    expect(document.activeElement).toBe(seat('product'));
    await user.keyboard(' ');
    expect(onSelectAgent).toHaveBeenLastCalledWith('product');

    rerender(<Hall2D {...props} selectedAgentId="product" />);
    expect(seat('product').getAttribute('aria-pressed')).toBe('true');
    expect(seat('architecture').getAttribute('aria-pressed')).toBe('false');
    expect(seat('product').querySelector('[data-testid="selection-ring"]')).not.toBeNull();
    await user.keyboard('{Enter}');
    expect(onSelectAgent).toHaveBeenLastCalledWith(null);
    expect(onSelectAgent).toHaveBeenCalledTimes(3);
  });

  it('toggles selection by click and clears it when the floor is clicked', async () => {
    const user = userEvent.setup();
    const { onSelectAgent, rerender, props } = renderHall();
    await user.click(seat('economics'));
    expect(onSelectAgent).toHaveBeenLastCalledWith('economics');

    rerender(<Hall2D {...props} selectedAgentId="economics" />);
    await user.click(seat('economics'));
    expect(onSelectAgent).toHaveBeenLastCalledWith(null);

    onSelectAgent.mockClear();
    await user.click(screen.getByTestId('hall-floor'));
    expect(onSelectAgent).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('ignores floor clicks when nothing is selected', () => {
    const { onSelectAgent } = renderHall();
    fireEvent.click(screen.getByTestId('hall-floor'));
    expect(onSelectAgent).not.toHaveBeenCalled();
  });

  it('shows a tooltip with scope, squad and hand-raise on hover', async () => {
    const user = userEvent.setup();
    renderHall({ agents: liveAgents(), phase: 'round', activeSpeakerId: 'architecture' });
    expect(screen.queryByRole('tooltip')).toBeNull();

    await user.hover(seat('security'));
    const tip = screen.getByRole('tooltip');
    const security = strategy.agents.find((a) => a.id === 'security')!;
    expect(tip.textContent).toContain(security.scope.summary);
    expect(tip.textContent).toContain('Security Officer');
    expect(tip.textContent).toContain('3 sub-agents');
    expect(tip.textContent).toContain('Threat Modeler');
    expect(tip.textContent).toContain('Personal data would sit unencrypted in the log');
    expect(seat('security').getAttribute('aria-describedby')).toBe(tip.id);

    await user.unhover(seat('security'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows the tooltip on keyboard focus with live sub-agent statuses', async () => {
    const user = userEvent.setup();
    renderHall({ agents: liveAgents(), phase: 'round', activeSpeakerId: 'architecture' });
    await user.tab();
    await user.tab();
    const tip = screen.getByRole('tooltip');
    expect(tip.dataset.agentId).toBe('product');
    expect(tip.textContent).toContain('1 working');
    expect(tip.textContent).toMatch(/done · critical/);
    await user.tab({ shift: true });
    expect(screen.getByRole('tooltip').dataset.agentId).toBe('architecture');
  });
  describe('Head of Council marker', () => {
    const head = () => screen.queryByTestId('hall-head');

    it('is absent without a head', () => {
      renderHall();
      expect(head()).toBeNull();
    });

    it('shows the head by name at the dais as an image, not a control', () => {
      renderHall({ head: { name: 'Chief of Staff', active: false } });
      const marker = screen.getByRole('img', { name: 'Chief of Staff (Head of Council)' });
      expect(marker).toBe(head());
      expect(marker.dataset.active).toBe('false');
      expect(marker.textContent).toContain('Chief of Staff');
      expect(within(marker).queryByTestId('hall-head-halo')).toBeNull();
      expect(screen.queryByRole('button', { name: /Chief of Staff/ })).toBeNull();
    });

    it('lights up and says it is working while active', () => {
      const { rerender, props } = renderHall({ head: { name: 'Head of Council', active: false } });
      expect(head()?.dataset.active).toBe('false');
      rerender(<Hall2D {...props} head={{ name: 'Head of Council', active: true }} />);
      const marker = screen.getByRole('img', {
        name: 'Head of Council · working',
      });
      expect(marker.dataset.active).toBe('true');
      expect(within(marker).getByTestId('hall-head-halo')).toBeTruthy();
    });

    it('moves the mode and phase captions down to make room for its name', () => {
      const y = () => Number(screen.getByTestId('hall-phase').getAttribute('y'));
      const { rerender, props } = renderHall();
      const without = y();
      rerender(<Hall2D {...props} head={{ name: 'Head of Council', active: false }} />);
      expect(y()).toBeGreaterThan(without);
    });

    it('does not take a seat or join the keyboard order', () => {
      renderHall({ council: councilOf(64), head: { name: 'Head of Council', active: true } });
      expect(document.querySelectorAll('[data-hall-seat]')).toHaveLength(64);
      expect(head()?.getAttribute('tabindex')).toBeNull();
    });
  });
});
