import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ConversationList, type ConversationListProps } from './ConversationList';

const recent = new Date(Date.now() - 5 * 60_000).toISOString();
const older = new Date(Date.now() - 3 * 24 * 3600_000).toISOString();

const conversations = [
  { id: 'c1', title: 'Legal review council', createdAt: recent, updatedAt: recent },
  { id: 'c2', title: 'Pricing debate', createdAt: older, updatedAt: older },
];

function renderList(overrides: Partial<ConversationListProps> = {}) {
  const props: ConversationListProps = {
    conversations,
    activeId: 'c1',
    canStartNew: true,
    onSelect: vi.fn<(id: string) => void>(),
    onNew: vi.fn<() => void>(),
    onDelete: vi.fn<(id: string) => Promise<boolean>>().mockResolvedValue(true),
    ...overrides,
  };
  render(<ConversationList {...props} />);
  return { props, nav: screen.getByRole('navigation', { name: 'Conversations' }) };
}

const item = (id: string) =>
  document.querySelector<HTMLElement>(`[data-conversation-id="${id}"]`) as HTMLElement;

describe('ConversationList', () => {
  it('lists conversations with relative dates and marks the active one', () => {
    renderList();
    const first = within(item('c1')).getByRole('button', { name: /^Legal review council/ });
    expect(first.getAttribute('aria-current')).toBe('true');
    expect(first.textContent).toContain('5 minutes ago');
    const second = within(item('c2')).getByRole('button', { name: /^Pricing debate/ });
    expect(second.getAttribute('aria-current')).toBeNull();
    expect(second.textContent).toContain('3 days ago');
  });

  it('selects a conversation and starts a new one', async () => {
    const { props } = renderList();
    await userEvent.click(screen.getByRole('button', { name: /^Pricing debate/ }));
    expect(props.onSelect).toHaveBeenCalledWith('c2');
    await userEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    expect(props.onNew).toHaveBeenCalledOnce();
  });

  it('cannot start a new conversation while the current one is empty', () => {
    renderList({ canStartNew: false });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'New conversation' }).disabled,
    ).toBe(true);
  });

  it('deletes only after an inline confirm', async () => {
    const { props } = renderList();
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete conversation “Pricing debate”' }),
    );
    const confirm = screen.getByRole('group', { name: 'Delete “Pricing debate”?' });
    expect(document.activeElement).toBe(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(props.onDelete).not.toHaveBeenCalled();

    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(props.onDelete).toHaveBeenCalledWith('c2');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New conversation' }));
  });

  it('cancels the confirm and returns focus to the delete button', async () => {
    const { props } = renderList();
    const remove = screen.getByRole('button', { name: 'Delete conversation “Pricing debate”' });
    await userEvent.click(remove);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('group')).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Delete conversation “Pricing debate”' }),
    );
    expect(props.onDelete).not.toHaveBeenCalled();
  });

  it('shows loading and empty states', () => {
    const { unmount } = render(
      <ConversationList
        conversations={null}
        activeId={null}
        canStartNew={false}
        onSelect={vi.fn()}
        onNew={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText('Loading…')).toBeTruthy();
    unmount();
    renderList({ conversations: [] });
    expect(screen.getByText('No conversations yet. Your first message starts one.')).toBeTruthy();
  });
});
