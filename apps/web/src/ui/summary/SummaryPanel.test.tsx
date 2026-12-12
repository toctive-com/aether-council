import {
  buildAgentMessagePayload,
  findPresetCouncil,
  indexCouncil,
  reduceEvents,
  type CouncilEvent,
  type CouncilSummary,
  type MessageId,
  type SessionView,
} from '@aether/shared';
import { createEventFactory } from '@aether/shared/testing';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SummaryPanel } from './SummaryPanel';

const council = findPresetCouncil('strategy-council')!;
const index = indexCouncil(council);

/** A view whose transcript holds one finished message per (agent, message id) pair and a user turn. */
function viewWith(messages: [agentId: string, messageId: string][]): SessionView {
  const f = createEventFactory();
  const events: CouncilEvent[] = [
    f.emit('session:started', {
      mode: 'debate',
      prompt: 'Should we rebuild checkout?',
      council,
      seed: 7,
      provider: { kind: 'mock' },
    }),
    f.emit('session:phase', { phase: 'round' }),
  ];
  for (const [agentId, messageId] of messages) {
    const scopeTag = index.agent(agentId)!.scope.in[0]!.tag;
    events.push(
      f.emit('agent:speaking_start', {
        councilAgentId: agentId,
        messageId,
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit(
        'agent:message',
        buildAgentMessagePayload(agentId, messageId, [
          { text: `Claim ${messageId}`, scopeTag, citationsToSubAgents: [] },
        ]),
      ),
      f.emit('agent:speaking_end', { councilAgentId: agentId, messageId }),
    );
  }
  events.push(
    f.emit('user:message', { messageId: 'u1', text: 'Costs?', targetAgentId: null, mentions: [] }),
  );
  return reduceEvents(events)!;
}

const view = viewWith([
  ['security', 'm1'],
  ['architecture', 'm2'],
  ['security', 'm3'],
]);

const summary: CouncilSummary = {
  chair: [
    { text: 'Security & Risk: tokenise card data.', messageIds: ['m1'] },
    {
      text: 'Architecture challenged Security twice.',
      messageIds: ['m1', 'm2', 'm3'],
    },
    { text: 'The user asked about cost.', messageIds: ['u1'] },
  ],
  sections: [
    { ownerAgentId: 'security', points: [{ text: 'Tokenise card data.', messageIds: ['m1'] }] },
    { ownerAgentId: 'architecture', points: [{ text: 'Mind the hop.', messageIds: ['m2'] }] },
  ],
};

function setup(s: CouncilSummary = summary, v: SessionView = view) {
  const onShowMessage = vi.fn<(messageId: MessageId) => void>();
  render(<SummaryPanel summary={s} index={index} view={v} onShowMessage={onShowMessage} />);
  return { onShowMessage, panel: screen.getByRole('region', { name: 'Council summary' }) };
}

describe('SummaryPanel', () => {
  it('shows the chair overview, then one section per member with its points', () => {
    const { panel } = setup();
    const chair = within(panel).getByTestId('summary-chair');
    expect(within(chair).getAllByTestId('summary-point')).toHaveLength(3);
    const sections = within(panel).getAllByTestId('summary-section');
    expect(sections.map((s) => s.dataset.owner)).toEqual(['security', 'architecture']);
    expect(within(sections[0]!).getByRole('heading').textContent).toBe('Security & Risk');
    expect(sections[1]!.textContent).toContain('Mind the hop.');
  });

  it('labels each citation with its author and numbers repeats of one author', () => {
    const { panel } = setup();
    const [, pair, user] = within(within(panel).getByTestId('summary-chair')).getAllByTestId(
      'summary-point',
    );
    const chips = within(pair!).getAllByTestId('summary-citation');
    expect(chips.map((c) => c.textContent)).toEqual([
      'Security & Risk 1',
      'Architecture & Systems',
      'Security & Risk 2',
    ]);
    expect(chips[0]!.getAttribute('aria-label')).toBe(
      "Show Security & Risk's message 1 in the transcript",
    );
    const you = within(user!).getByTestId('summary-citation');
    expect(you.textContent).toBe('You');
    expect(you.getAttribute('aria-label')).toBe('Show your message in the transcript');
  });

  it('asks to show the cited message when a citation is clicked', async () => {
    const user = userEvent.setup();
    const { panel, onShowMessage } = setup();
    const section = within(panel).getAllByTestId('summary-section')[1]!;
    await user.click(
      within(section).getByRole('button', { name: /Architecture & Systems's message/ }),
    );
    expect(onShowMessage).toHaveBeenCalledExactlyOnceWith('m2');
  });

  it('falls back to a neutral label when a cited message is not in the transcript', () => {
    setup({ chair: [{ text: 'Orphan point.', messageIds: ['gone'] }], sections: [] });
    const chip = screen.getByTestId('summary-citation');
    expect(chip.textContent).toBe('Message');
    expect(chip.getAttribute('aria-label')).toBe('Show the cited message in the transcript');
  });

  it('previews six member sections and expands to all of them', async () => {
    const user = userEvent.setup();
    // Owners outside the council still render (by id), which keeps the fixture small.
    const ids = Array.from({ length: 9 }, (_, i) => `member-${i}`);
    setup({
      chair: [],
      sections: ids.map((id) => ({
        ownerAgentId: id,
        points: [{ text: `Point from ${id}`, messageIds: ['m1'] }],
      })),
    });
    expect(screen.getAllByTestId('summary-section')).toHaveLength(6);
    const toggle = screen.getByRole('button', { name: `Show all ${ids.length} members` });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle);
    expect(screen.getAllByTestId('summary-section')).toHaveLength(ids.length);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent).toBe('Show fewer members');
  });

  it('says so when the round produced no claims', () => {
    setup({ chair: [], sections: [] });
    expect(screen.getByText('No member made a claim this round.')).toBeTruthy();
    expect(screen.queryByTestId('summary-chair')).toBeNull();
  });
});
