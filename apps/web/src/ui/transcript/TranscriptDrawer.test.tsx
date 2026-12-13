import {
  buildAgentMessagePayload,
  findPresetCouncil,
  formatDeferralLine,
  reduceEvents,
  type AgentId,
  type CouncilEvent,
  type SessionMode,
  type SessionView,
  type TurnKind,
} from '@aether/shared';
import { createEventFactory, type EventFactory } from '@aether/shared/testing';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranscriptTab } from '../../state/session-store';
import { TranscriptDrawer, type TranscriptDrawerProps } from './TranscriptDrawer';

const council = findPresetCouncil('strategy-council')!;

/** Builds a session event stream fluently and folds it with the shared reducer. */
class Session {
  readonly f: EventFactory = createEventFactory();
  readonly events: CouncilEvent[] = [];

  constructor(mode: SessionMode = 'debate') {
    this.push(
      this.f.emit('session:started', {
        mode,
        prompt: 'Should we rebuild checkout?',
        council,
        seed: 7,
        provider: { kind: 'mock' },
      }),
    );
  }

  push(...events: CouncilEvent[]): this {
    this.events.push(...events);
    return this;
  }

  phase(phase: 'dispatch' | 'subagents' | 'round' | 'cross_exam' | 'linking'): this {
    return this.push(this.f.emit('session:phase', { phase }));
  }

  start(
    agentId: AgentId,
    messageId: string,
    opts: { turnKind?: TurnKind; spotlight?: boolean; inReplyTo?: string } = {},
  ): this {
    return this.push(
      this.f.emit('agent:speaking_start', {
        councilAgentId: agentId,
        messageId,
        turnKind: opts.turnKind ?? 'position',
        isSpotlightDiscussion: opts.spotlight ?? false,
        ...(opts.inReplyTo ? { inReplyToMessageId: opts.inReplyTo } : {}),
      }),
    );
  }

  token(agentId: AgentId, messageId: string, delta: string): this {
    return this.push(this.f.emit('agent:token', { councilAgentId: agentId, messageId, delta }));
  }

  finish(
    agentId: AgentId,
    messageId: string,
    text: string,
    scopeTag: string,
    cites: string[] = [],
  ) {
    return this.push(
      this.f.emit(
        'agent:message',
        buildAgentMessagePayload(agentId, messageId, [
          { text, scopeTag, citationsToSubAgents: cites },
        ]),
      ),
      this.f.emit('agent:speaking_end', { councilAgentId: agentId, messageId }),
    );
  }

  say(
    agentId: AgentId,
    messageId: string,
    text: string,
    scopeTag: string,
    cites: string[] = [],
    opts: Parameters<Session['start']>[2] = {},
  ): this {
    return this.start(agentId, messageId, opts)
      .token(agentId, messageId, text)
      .finish(agentId, messageId, text, scopeTag, cites);
  }

  view(): SessionView {
    return reduceEvents(this.events)!;
  }
}

/** A realistic debate: a cited position, a deferral, a challenge, a defense, a hand-raise, the user. */
function debate(): Session {
  const s = new Session('debate').phase('subagents');
  s.push(
    s.f.emit('subagent:completed', {
      councilAgentId: 'security',
      subAgentId: 'threat-modeler',
      findingSummary: 'Card data crosses two new services.',
      severity: 'critical',
    }),
  );
  s.phase('round');
  s.say('security', 'm1', 'Tokenise card data before it leaves the edge.', 'sec.data-privacy', [
    'threat-modeler',
    'access-data-guard',
  ]);
  s.push(
    s.f.emit('agent:deferral', {
      councilAgentId: 'security',
      messageId: 'm1',
      topic: 'Resource budget',
      toAgentId: 'economics',
    }),
    s.f.emit('crossexam:challenge', {
      challengerId: 'architecture',
      targetAgentId: 'security',
      targetMessageId: 'm1',
      intersectingTag: 'sec.data-privacy',
    }),
  );
  s.say('architecture', 'm2', 'Tokenisation adds a hop to the payment path.', 'arch.latency', [], {
    turnKind: 'challenge',
    inReplyTo: 'm1',
  });
  s.push(
    s.f.emit('agent:domain_ping', {
      councilAgentId: 'execution',
      reasonInScope: 'A new vault service shifts the milestone plan.',
      scopeTag: 'exec.milestones',
      severity: 'notable',
      triggeredByAgentId: 'architecture',
      triggeringMessageId: 'm2',
    }),
    s.f.emit('user:message', {
      messageId: 'u1',
      text: 'What would the vault cost per month?',
      targetAgentId: 'economics',
      mentions: ['economics', 'all'],
    }),
  );
  return s;
}

function setup(view: SessionView, overrides: Partial<TranscriptDrawerProps> = {}) {
  const spies = {
    onTabChange: vi.fn<(tab: TranscriptTab) => void>(),
    onSelectAgent: vi.fn<(id: AgentId | null) => void>(),
    onToggleCollapsed: vi.fn<() => void>(),
  };
  const props: TranscriptDrawerProps = {
    view,
    tab: 'all',
    selectedAgentId: null,
    collapsed: false,
    ...spies,
    ...overrides,
  };
  const utils = render(<TranscriptDrawer {...props} />);
  return {
    ...utils,
    spies,
    rerenderWith: (p: Partial<TranscriptDrawerProps>) =>
      utils.rerender(<TranscriptDrawer {...props} {...p} />),
  };
}

const entries = () => screen.queryAllByTestId('transcript-entry');
const entryOfKind = (kind: string) => entries().filter((e) => e.dataset.kind === kind);

describe('TranscriptDrawer entries', () => {
  it('renders every kind of council entry with names, labels and canonical wording', () => {
    setup(debate().view());

    expect(entries().map((e) => e.dataset.kind)).toEqual([
      'agent',
      'deferral',
      'challenge',
      'agent',
      'ping',
      'user',
    ]);
    // Findings are only in the agent tab.
    expect(entryOfKind('finding')).toHaveLength(0);

    const [position, challengeTurn] = entryOfKind('agent');
    expect(position!.dataset.messageId).toBe('m1');
    expect(within(position!).getByRole('button', { name: 'Security & Risk' })).toBeTruthy();
    expect(position!.textContent).toContain('Security Officer');
    expect(position!.textContent).toContain('Position');
    expect(position!.textContent).toContain('Tokenise card data before it leaves the edge.');
    expect(challengeTurn!.textContent).toContain('Challenge');

    const deferral = entryOfKind('deferral')[0]!;
    expect(deferral.textContent).toContain(
      formatDeferralLine('Economics & Unit Cost', 'Resource budget'),
    );
    expect(deferral.textContent).toContain('Security & Risk');

    const challenge = entryOfKind('challenge')[0]!;
    expect(challenge.querySelector('[aria-hidden]')?.textContent).toBe('VS'); // decorative marker
    expect(challenge.querySelector('p')!.textContent).toBe(
      'Architecture & Systems challenges Security & Risk on Data privacy',
    );
    expect(entryOfKind('ping')[0]!.textContent).toContain(
      '✋Execution & Delivery raised a hand (notable): A new vault service shifts the milestone plan.',
    );

    const user = entryOfKind('user')[0]!;
    expect(user.textContent).toContain('Economics & Unit Cost');
    expect(user.textContent).toContain('What would the vault cost per month?');
    expect(within(user).getByRole('list', { name: 'Mentions' }).textContent).toBe(
      '@Economics & Unit Cost@all',
    );
  });

  it('labels a council-wide user message as addressed to the Council', () => {
    const s = new Session().phase('round');
    s.push(
      s.f.emit('user:message', {
        messageId: 'u1',
        text: 'Thoughts?',
        targetAgentId: null,
        mentions: [],
      }),
    );
    setup(s.view());
    expect(entryOfKind('user')[0]!.textContent).toMatch(/^You\s*→\s*to Council/);
  });

  it('shows scope labels as chips (tag in the title) and cited sub-agent names', () => {
    setup(debate().view());
    const position = entryOfKind('agent')[0]!;
    const chip = within(position).getByRole('list', { name: 'Scope' }).querySelector('li')!;
    expect(chip.textContent).toBe('Data privacy');
    expect(chip.title).toBe('sec.data-privacy');
    expect(position.textContent).toContain('Sub-agents: Threat Modeler, Access & Data Guard');
    // No citations, no sources line.
    expect(entryOfKind('agent')[1]!.textContent).not.toContain('Sub-agents:');
  });

  it('gives each turn kind a short label and marks spotlight replies as 1-on-1', () => {
    const kinds: [TurnKind, string][] = [
      ['position', 'Position'],
      ['challenge', 'Challenge'],
      ['defense', 'Defense'],
      ['plan_contribution', 'Plan'],
      ['spotlight_reply', 'Reply'],
      ['invited', 'Invited'],
    ];
    const s = new Session().phase('round');
    kinds.forEach(([turnKind], i) =>
      s.say('product', `p${i}`, `Turn ${i}.`, 'prod.user-value', [], {
        turnKind,
        spotlight: turnKind === 'spotlight_reply',
      }),
    );
    setup(s.view());
    const rows = entryOfKind('agent');
    kinds.forEach(([, label], i) =>
      expect(rows[i]!.querySelector('header')!.textContent).toContain(label),
    );
    expect(rows.filter((r) => r.textContent.includes('1-on-1'))).toEqual([rows[4]]);
  });

  it('shows the streaming caret only while the message streams', () => {
    const s = new Session()
      .phase('round')
      .start('security', 'm1')
      .token('security', 'm1', 'Tokenise');
    const { rerenderWith } = setup(s.view());
    const row = entryOfKind('agent')[0]!;
    expect(within(row).getByTestId('streaming-caret')).toBeTruthy();
    expect(row.getAttribute('aria-busy')).toBe('true');

    s.finish('security', 'm1', 'Tokenise card data.', 'sec.data-privacy');
    rerenderWith({ view: s.view() });
    expect(screen.queryByTestId('streaming-caret')).toBeNull();
    expect(entryOfKind('agent')[0]!.textContent).toContain('Tokenise card data.');
  });

  it('notes a message cut short when the session ended mid-turn', () => {
    const s = new Session().phase('round').start('security', 'm1').token('security', 'm1', 'Half');
    s.push(s.f.emit('session:completed', {}));
    setup(s.view());
    const row = entryOfKind('agent')[0]!;
    expect(within(row).queryByTestId('streaming-caret')).toBeNull();
    expect(within(row).getByTestId('cut-short').textContent).toContain('cut short');
  });

  it('calls onSelectAgent when an agent name is clicked', async () => {
    const user = userEvent.setup();
    const { spies } = setup(debate().view());
    await user.click(screen.getAllByRole('button', { name: 'Architecture & Systems' })[0]!);
    expect(spies.onSelectAgent).toHaveBeenCalledWith('architecture');
  });

  it('jumps to and highlights the message being replied to', async () => {
    const user = userEvent.setup();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    setup(debate().view());
    const reply = within(entryOfKind('agent')[1]!).getByRole('button', {
      name: /in reply to Security & Risk/,
    });
    await user.click(reply);
    expect(scrollIntoView).toHaveBeenCalled();
    expect(entryOfKind('agent')[0]!.dataset.highlighted).toBe('true');
    // The deferral raised in m1 shares the message id but is not the target.
    expect(entryOfKind('deferral')[0]!.dataset.highlighted).toBeUndefined();
  });

  describe('jump requests', () => {
    let frames: FrameRequestCallback[] = [];
    let scrollIntoView = vi.fn();
    beforeEach(() => {
      frames = [];
      scrollIntoView = vi.fn();
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
      vi.stubGlobal('cancelAnimationFrame', (id: number) => {
        frames[id - 1] = () => {};
      });
      Element.prototype.scrollIntoView = scrollIntoView;
    });
    afterEach(() => vi.unstubAllGlobals());
    const flushFrames = () =>
      act(() => {
        const due = frames;
        frames = [];
        due.forEach((cb) => cb(0));
      });
    const highlighted = () => entries().filter((e) => e.dataset.highlighted === 'true');

    it('scrolls to and highlights the requested message on the next frame', () => {
      const { rerenderWith } = setup(debate().view());
      rerenderWith({ jumpRequest: { messageId: 'm2', nonce: 1 } });
      expect(highlighted()).toHaveLength(0);
      flushFrames();
      expect(scrollIntoView).toHaveBeenCalledOnce();
      expect(highlighted()).toEqual([entryOfKind('agent')[1]]);
    });

    it('keeps looking for a message that renders a few frames late', () => {
      const s = debate();
      const { rerenderWith } = setup(s.view());
      rerenderWith({ jumpRequest: { messageId: 'm9', nonce: 1 } });
      flushFrames();
      flushFrames();
      expect(scrollIntoView).not.toHaveBeenCalled();
      rerenderWith({
        view: s.start('product', 'm9').view(),
        jumpRequest: { messageId: 'm9', nonce: 1 },
      });
      flushFrames();
      expect(scrollIntoView).toHaveBeenCalledOnce();
      expect(highlighted().map((e) => e.dataset.messageId)).toEqual(['m9']);
    });

    it("jumps to the Head of Council's questions to members", () => {
      const s = debate();
      s.push(
        s.f.emit('head:directed', {
          messageId: 'h1',
          text: 'Security, how long would the review take?',
          targetAgentIds: ['security'],
        }),
      );
      const { rerenderWith } = setup(s.view());
      rerenderWith({ jumpRequest: { messageId: 'h1', nonce: 1 } });
      flushFrames();
      expect(highlighted()).toEqual(entryOfKind('head_directive'));
    });

    it('honours each request once, even when a tab switch remounts the log', () => {
      const view = debate().view();
      const { rerenderWith } = setup(view, { tab: 'agent', selectedAgentId: 'security' });
      // The parent switches to the whole council in the same update as the request.
      rerenderWith({
        tab: 'all',
        selectedAgentId: 'security',
        jumpRequest: { messageId: 'm2', nonce: 1 },
      });
      flushFrames();
      expect(scrollIntoView).toHaveBeenCalledOnce();
      // Later tab changes remount the log again without replaying the old jump.
      rerenderWith({
        tab: 'agent',
        selectedAgentId: 'security',
        jumpRequest: { messageId: 'm2', nonce: 1 },
      });
      rerenderWith({
        tab: 'all',
        selectedAgentId: 'security',
        jumpRequest: { messageId: 'm2', nonce: 1 },
      });
      flushFrames();
      expect(scrollIntoView).toHaveBeenCalledOnce();
      // A new nonce repeats the jump for the same message.
      rerenderWith({
        tab: 'all',
        selectedAgentId: 'security',
        jumpRequest: { messageId: 'm2', nonce: 2 },
      });
      flushFrames();
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
    });
  });

  it('only re-renders the entry that changed when a token arrives', () => {
    const s = debate().start('product', 'm3').token('product', 'm3', 'Users ');
    const { rerenderWith } = setup(s.view());
    const before = entries();
    s.token('product', 'm3', 'abandon carts.');
    rerenderWith({ view: s.view() });
    const after = entries();
    // Same DOM nodes everywhere; only the streaming message's text changed.
    after.forEach((node, i) => expect(node).toBe(before[i]));
    expect(after.at(-1)!.textContent).toContain('Users abandon carts.');
  });
});

describe('TranscriptDrawer tabs', () => {
  it('exposes a real tablist and calls onTabChange on click', async () => {
    const user = userEvent.setup();
    const { spies } = setup(debate().view(), { selectedAgentId: 'security' });
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['All council', 'Security & Risk+ sub-agents']);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    const panel = screen.getByRole('tabpanel');
    expect(tabs[0]!.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[0]!.id);

    await user.click(tabs[1]!);
    expect(spies.onTabChange).toHaveBeenCalledWith('agent');
  });

  it('moves between enabled tabs with the arrow keys, Home and End', async () => {
    const user = userEvent.setup();
    const { spies, rerenderWith } = setup(new Session('goal').view(), {
      selectedAgentId: 'security',
    });
    const [all, agent, plan] = screen.getAllByRole('tab');
    expect(all!.tabIndex).toBe(0);
    expect(agent!.tabIndex).toBe(-1);

    all!.focus();
    await user.keyboard('{ArrowRight}');
    expect(spies.onTabChange).toHaveBeenLastCalledWith('agent');
    expect(document.activeElement).toBe(agent);

    rerenderWith({ tab: 'agent' });
    await user.keyboard('{ArrowRight}');
    expect(spies.onTabChange).toHaveBeenLastCalledWith('plan');
    expect(document.activeElement).toBe(plan);

    rerenderWith({ tab: 'plan' });
    await user.keyboard('{ArrowRight}'); // wraps around
    expect(spies.onTabChange).toHaveBeenLastCalledWith('all');
    expect(document.activeElement).toBe(all);
    rerenderWith({ tab: 'all' });
    await user.keyboard('{End}');
    expect(spies.onTabChange).toHaveBeenLastCalledWith('plan');
    await user.keyboard('{ArrowLeft}'); // still 'all' (parent did not re-render): wraps to plan
    expect(spies.onTabChange).toHaveBeenLastCalledWith('plan');
    rerenderWith({ tab: 'plan' });
    await user.keyboard('{Home}');
    expect(spies.onTabChange).toHaveBeenLastCalledWith('all');
  });

  it('disables the agent tab with a hint when no agent is selected, and skips it with arrows', async () => {
    const user = userEvent.setup();
    const { spies } = setup(new Session('goal').view());
    const [all, agent] = screen.getAllByRole('tab');
    expect(agent!.getAttribute('aria-disabled')).toBe('true');
    expect(agent!.title).toBe('Select an agent in the hall');
    expect(document.getElementById(agent!.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Select an agent in the hall',
    );

    await user.click(agent!);
    expect(spies.onTabChange).not.toHaveBeenCalled();

    all!.focus();
    await user.keyboard('{ArrowRight}');
    expect(spies.onTabChange).toHaveBeenLastCalledWith('plan');
  });

  it('falls back to All council when the agent tab is requested without a selection', () => {
    setup(debate().view(), { tab: 'agent' });
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('All council');
    expect(entries()).toHaveLength(6);
  });

  it('shows the Goal plan tab only in goal mode', () => {
    const { unmount } = setup(debate().view());
    expect(screen.queryByRole('tab', { name: 'Goal plan' })).toBeNull();
    unmount();
    setup(new Session('goal').view());
    expect(screen.getByRole('tab', { name: 'Goal plan' })).toBeTruthy();
  });

  it('shows the selected agent, its findings and everything addressed to it in the agent tab', async () => {
    const user = userEvent.setup();
    const { spies } = setup(debate().view(), { tab: 'agent', selectedAgentId: 'security' });
    const selected = screen.getByRole('tab', { selected: true });
    expect(selected.textContent).toContain('Security & Risk');
    expect(entries().map((e) => e.dataset.kind)).toEqual([
      'finding',
      'agent',
      'deferral',
      'challenge',
      'user', // @all mention
    ]);
    const finding = entryOfKind('finding')[0]!;
    expect(finding.textContent).toContain('Threat Modeler');
    expect(finding.textContent).toContain('critical');
    expect(finding.textContent).toContain('Card data crosses two new services.');

    await user.click(screen.getByRole('button', { name: 'Show all' }));
    expect(spies.onSelectAgent).toHaveBeenCalledWith(null);
  });

  it('shows only plan contributions in the plan tab', () => {
    const s = new Session('goal').phase('round');
    s.say('security', 'm1', 'Ship MFA first.', 'sec.access');
    s.say('execution', 'm2', 'Step: stand up the vault.', 'exec.milestones', [], {
      turnKind: 'plan_contribution',
    });
    setup(s.view(), { tab: 'plan' });
    expect(entries().map((e) => e.dataset.messageId)).toEqual(['m2']);
    expect(entries()[0]!.textContent).toContain('Plan');
  });
});

describe('TranscriptDrawer empty states', () => {
  it('explains that the council is consulting before anyone speaks', () => {
    setup(new Session().phase('subagents').view());
    expect(screen.getByTestId('transcript-empty').textContent).toContain(
      'The council is still consulting its sub-agents.',
    );
  });

  it('has its own copy for the plan and agent tabs', () => {
    const view = new Session('goal').phase('round').view();
    const { rerenderWith } = setup(view, { tab: 'plan' });
    expect(screen.getByTestId('transcript-empty').textContent).toContain(
      'No plan contributions yet.',
    );
    rerenderWith({ tab: 'agent', selectedAgentId: 'economics' });
    expect(screen.getByTestId('transcript-empty').textContent).toContain(
      'Economics & Unit Cost has nothing on the record yet.',
    );
    rerenderWith({ tab: 'all', selectedAgentId: null });
    expect(screen.getByTestId('transcript-empty').textContent).toContain(
      'Nothing has been said yet.',
    );
  });
});

describe('TranscriptDrawer collapse', () => {
  it('renders a rail with the entry count that expands on click', async () => {
    const user = userEvent.setup();
    const { spies } = setup(debate().view(), { collapsed: true });
    const root = screen.getByTestId('transcript');
    expect(root.dataset.collapsed).toBe('true');
    expect(screen.queryByRole('log')).toBeNull();
    expect(within(root).getByLabelText('6 entries').textContent).toBe('6');
    const toggle = screen.getByRole('button', { name: 'Expand council transcript' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle);
    expect(spies.onToggleCollapsed).toHaveBeenCalledTimes(1);
  });

  it('has a header with title, count and a collapse button when expanded', async () => {
    const user = userEvent.setup();
    const { spies } = setup(debate().view());
    expect(screen.getByRole('heading', { name: 'Council transcript' })).toBeTruthy();
    expect(screen.getByTestId('transcript-count').textContent).toBe('6');
    const toggle = screen.getByRole('button', { name: 'Collapse council transcript' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await user.click(toggle);
    expect(spies.onToggleCollapsed).toHaveBeenCalledTimes(1);
  });
});

describe('TranscriptDrawer accessibility', () => {
  it('silences the log (role=log is implicitly polite) so streamed tokens are not read out', () => {
    setup(
      new Session().phase('round').start('security', 'm1').token('security', 'm1', 'Hi').view(),
    );
    const log = screen.getByRole('log');
    expect(log.getAttribute('aria-live')).toBe('off');
    expect(log.querySelectorAll('[aria-live]')).toHaveLength(0);
  });

  it('announces a completed message politely, but never streaming tokens', () => {
    const s = debate().start('product', 'm3').token('product', 'm3', 'Users abandon');
    const { rerenderWith } = setup(s.view());
    const announcer = screen.getByTestId('transcript-announcer');
    expect(announcer.getAttribute('aria-live')).toBe('polite');
    // Messages finished before mount are history, not news.
    expect(announcer.textContent).toBe('');

    s.token('product', 'm3', ' carts');
    rerenderWith({ view: s.view() });
    expect(announcer.textContent).toBe('');

    s.finish('product', 'm3', 'Users abandon carts.', 'prod.user-value');
    rerenderWith({ view: s.view() });
    expect(announcer.textContent).toBe('Product & Scope finished speaking');
    expect(announcer.textContent).not.toContain('Users');
  });
});

describe('TranscriptDrawer auto-scroll', () => {
  function layout(el: HTMLElement, metrics: { scrollHeight: number; clientHeight: number }) {
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: metrics.scrollHeight });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: metrics.clientHeight });
  }

  it('follows new content at the bottom and offers "Jump to latest" after scrolling up', async () => {
    const user = userEvent.setup();
    const s = debate();
    const { rerenderWith } = setup(s.view());
    const log = screen.getByRole('log');

    // At the bottom: new content keeps the log pinned.
    layout(log, { scrollHeight: 1000, clientHeight: 300 });
    s.start('product', 'm3').token('product', 'm3', 'Users');
    rerenderWith({ view: s.view() });
    expect(log.scrollTop).toBe(1000);

    // Within the 48px threshold still counts as the bottom.
    act(() => {
      log.scrollTop = 660;
      fireEvent.scroll(log);
    });
    s.token('product', 'm3', ' abandon');
    layout(log, { scrollHeight: 1040, clientHeight: 300 });
    rerenderWith({ view: s.view() });
    expect(log.scrollTop).toBe(1040);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();

    // Scrolled up: position is kept and no button until something new arrives.
    act(() => {
      log.scrollTop = 200;
      fireEvent.scroll(log);
    });
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    s.token('product', 'm3', ' carts');
    layout(log, { scrollHeight: 1100, clientHeight: 300 });
    rerenderWith({ view: s.view() });
    expect(log.scrollTop).toBe(200);

    await user.click(screen.getByRole('button', { name: 'Jump to latest' }));
    expect(log.scrollTop).toBe(1100);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });
});
