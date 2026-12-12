import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  compliance,
  deleteProposal,
  editProposal,
  proposal,
  sessionProposal,
  strategy,
} from './assistant.fixtures';
import { pickPreviewProposal } from './preview';
import { ProposalPreview } from './ProposalPreview';
import { relativeTime } from './relative-time';

describe('pickPreviewProposal', () => {
  const create = proposal({ id: 'a', createdAt: '2026-12-12T10:00:00.000Z', status: 'applied' });
  const edit = editProposal({ id: 'b', createdAt: '2026-12-12T10:05:00.000Z' });
  const later = editProposal({
    id: 'c',
    createdAt: '2026-12-12T10:10:00.000Z',
    status: 'rejected',
  });
  const del = deleteProposal({ createdAt: '2026-12-12T10:20:00.000Z' });
  const session = sessionProposal({ createdAt: '2026-12-12T10:30:00.000Z' });

  it('prefers the proposal the user picked', () => {
    expect(pickPreviewProposal([create, edit, later], 'a')?.id).toBe('a');
  });

  it('otherwise shows the latest pending one with a council', () => {
    expect(pickPreviewProposal([later, create, edit, del, session], null)?.id).toBe('b');
  });

  it('falls back to the latest previewable one, and to nothing', () => {
    expect(pickPreviewProposal([create, later], null)?.id).toBe('c');
    expect(pickPreviewProposal([create, later], 'gone')?.id).toBe('c');
    expect(pickPreviewProposal([del, session], null)).toBeNull();
  });
});

describe('ProposalPreview', () => {
  it('has an empty state', () => {
    render(<ProposalPreview proposal={null} />);
    expect(screen.getByTestId('assistant-preview').dataset.empty).toBe('true');
    expect(screen.getByText('Nothing to preview yet.')).toBeTruthy();
  });

  it('shows a new council in the hall and its roster', () => {
    const p = proposal();
    render(<ProposalPreview proposal={p} />);
    expect(screen.getByRole('group', { name: /Legal Review hall/ })).toBeTruthy();
    expect(screen.getByTestId('preview-counts').textContent).toBe('3 members · new council');
    const members = screen.getAllByTestId('preview-member');
    expect(members.map((m) => m.dataset.agentId)).toEqual(p.after!.agents.map((a) => a.id));
    expect(members[0]!.textContent).toContain(
      `Sub-agents: ${p.after!.agents[0]!.subAgents.map((s) => s.name).join(', ')}`,
    );
    // Every member of a new council is new; no badges needed.
    expect(screen.queryByText('New')).toBeNull();
  });

  it('highlights what an edit adds, changes and removes', async () => {
    render(<ProposalPreview proposal={editProposal()} />);
    expect(screen.getByTestId('preview-counts').textContent).toBe(
      `Members: ${strategy.agents.length} → ${strategy.agents.length}`,
    );
    const member = (id: string) =>
      screen.getAllByTestId('preview-member').find((m) => m.dataset.agentId === id)!;
    expect(within(member(compliance.id)).getByText('New')).toBeTruthy();
    expect(within(member(strategy.agents[0]!.id)).getByText('Changed')).toBeTruthy();
    expect(within(member(strategy.agents[1]!.id)).queryByText(/New|Changed/)).toBeNull();
    expect(screen.getByTestId('preview-removed').textContent).toContain(
      strategy.agents.at(-1)!.name,
    );

    const button = within(member(compliance.id)).getByRole<HTMLButtonElement>('button');
    await userEvent.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('relativeTime', () => {
  const now = Date.parse('2026-12-12T12:00:00.000Z');
  it('describes how long ago', () => {
    expect(relativeTime('2026-12-12T11:59:40.000Z', now)).toBe('just now');
    expect(relativeTime('2026-12-12T11:55:00.000Z', now)).toBe('5 minutes ago');
    expect(relativeTime('2026-12-12T09:00:00.000Z', now)).toBe('3 hours ago');
    expect(relativeTime('2026-12-11T12:00:00.000Z', now)).toBe('yesterday');
    expect(relativeTime('nonsense', now)).toBe('');
  });
});
