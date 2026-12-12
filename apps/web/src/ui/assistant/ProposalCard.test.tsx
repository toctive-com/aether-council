import type { AssistantProposal } from '@aether/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  deleteProposal,
  editProposal,
  proposal,
  sessionProposal,
  strategy,
} from './assistant.fixtures';
import { ProposalCard } from './ProposalCard';
import { STALE_EXPLANATION } from './proposal-text';

vi.mock('@tanstack/react-router', async () => (await import('./router.mock')).routerMock);

function renderCard(p: AssistantProposal, extra: { deciding?: boolean; busy?: boolean } = {}) {
  const onConfirm = vi.fn<(id: string) => void>();
  const onReject = vi.fn<(id: string) => void>();
  const onNavigate = vi.fn<() => void>();
  render(
    <ProposalCard
      proposal={p}
      deciding={extra.deciding ?? false}
      busy={extra.busy ?? false}
      onConfirm={onConfirm}
      onReject={onReject}
      onNavigate={onNavigate}
    />,
  );
  const card = screen.getByRole('article', { name: p.summary });
  return { card, onConfirm, onReject, onNavigate };
}

const hrefs = (card: HTMLElement) =>
  within(card)
    .queryAllByRole('link')
    .map((a) => [a.textContent, a.getAttribute('href')]);

describe('ProposalCard', () => {
  it('previews a new council and confirms it', async () => {
    const { card, onConfirm, onReject } = renderCard(proposal());
    expect(card.dataset.kind).toBe('create_council');
    expect(within(card).getByTestId('proposal-status').textContent).toBe('Awaiting your OK');
    expect(card.textContent).toContain('New council');
    expect(card.textContent).toContain('Members · 3');
    for (const agent of strategy.agents.slice(0, 3)) {
      expect(card.textContent).toContain(agent.name);
      expect(card.textContent).toContain(agent.subAgents[0]!.name);
    }
    await userEvent.click(within(card).getByRole<HTMLButtonElement>('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledWith('p1');
    await userEvent.click(within(card).getByRole<HTMLButtonElement>('button', { name: 'Reject' }));
    expect(onReject).toHaveBeenCalledWith('p1');
  });

  it('renders an edit as its diff', () => {
    const { card } = renderCard(editProposal());
    const diff = within(card).getByTestId('council-diff');
    expect(diff.textContent).toContain('Added members');
    expect(diff.textContent).toContain('Compliance');
  });

  it('asks before deleting, with danger wording and the member count', () => {
    const { card } = renderCard(deleteProposal());
    expect(card.textContent).toContain(
      `Deleting “Strategy Council” removes the council and its ${strategy.agents.length} members.`,
    );
    expect(
      within(card).getByRole<HTMLButtonElement>('button', { name: 'Delete council' }),
    ).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(within(card).getByRole('list', { name: 'Notes' }).textContent).toContain(
      'Past sessions with this council stay viewable',
    );
  });

  it('shows a session’s council, mode and prompt', () => {
    const { card } = renderCard(sessionProposal());
    expect(card.textContent).toContain('Strategy Council');
    expect(card.textContent).toContain('Open Debate');
    expect(card.textContent).toContain('Should we raise prices?');
  });

  it('disables the actions while a decision is in flight', () => {
    const { card } = renderCard(proposal(), { deciding: true, busy: true });
    expect(within(card).getByRole<HTMLButtonElement>('button', { name: 'Confirm' }).disabled).toBe(
      true,
    );
    expect(within(card).getByRole<HTMLButtonElement>('button', { name: 'Reject' }).disabled).toBe(
      true,
    );
    expect(within(card).getByRole('status').textContent).toBe('Working…');
  });

  it('links to the council once a create is applied', async () => {
    const { card, onNavigate } = renderCard(
      proposal({
        status: 'applied',
        councilId: 'legal-review',
        result: { councilId: 'legal-review' },
      }),
    );
    expect(within(card).getByTestId('proposal-status').textContent).toBe('Applied');
    expect(within(card).queryByRole('button')).toBeNull();
    expect(hrefs(card)).toEqual([
      ['Open council', '/councils/legal-review'],
      ['Edit', '/councils/legal-review/edit'],
    ]);
    expect(within(card).getByRole('link', { name: 'Open council Legal Review' })).toBeTruthy();
    await userEvent.click(within(card).getByRole('link', { name: 'Open council Legal Review' }));
    expect(onNavigate).toHaveBeenCalledOnce();
  });

  it('links to the session and its replay once started', () => {
    const { card } = renderCard(
      sessionProposal({ status: 'applied', result: { councilId: strategy.id, sessionId: 's-9' } }),
    );
    expect(hrefs(card)).toEqual([
      ['Open session', '/sessions/s-9'],
      ['Replay', '/sessions/s-9/replay'],
    ]);
    // Never collides with the session page's own "Replay" link.
    expect(within(card).queryByRole('link', { name: 'Replay' })).toBeNull();
  });

  it('explains rejected, stale and failed outcomes', () => {
    const { card: rejected } = renderCard(proposal({ id: 'a', status: 'rejected' }));
    expect(rejected.textContent).toContain('You rejected this; nothing was changed.');
    expect(within(rejected).getByTestId('proposal-status').textContent).toBe('Rejected');

    const { card: stale } = renderCard(
      editProposal({ id: 'b', summary: 'Stale one', status: 'stale' }),
    );
    expect(stale.textContent).toContain(STALE_EXPLANATION);
    expect(within(stale).getByTestId('proposal-status').textContent).toBe('Out of date');

    const { card: failed } = renderCard(
      proposal({ id: 'c', summary: 'Failed one', status: 'failed', result: { error: 'Id taken' } }),
    );
    expect(failed.textContent).toContain('Id taken');
    expect(within(failed).getByTestId('proposal-status').textContent).toBe('Failed');
    expect(within(failed).queryByRole('link')).toBeNull();
  });

  it('offers the full page’s preview for proposals with a council', async () => {
    const onPreview = vi.fn<(id: string) => void>();
    const { rerender } = render(
      <ProposalCard
        proposal={editProposal()}
        deciding={false}
        busy={false}
        onConfirm={vi.fn()}
        onReject={vi.fn()}
        onPreview={onPreview}
        previewed={false}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(onPreview).toHaveBeenCalledWith('p-edit');
    rerender(
      <ProposalCard
        proposal={deleteProposal()}
        deciding={false}
        busy={false}
        onConfirm={vi.fn()}
        onReject={vi.fn()}
        onPreview={onPreview}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
  });
});
