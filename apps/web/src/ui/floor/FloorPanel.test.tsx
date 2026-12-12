import { findPresetCouncil, indexCouncil, type PendingPing } from '@aether/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FloorPanel, type FloorPanelProps } from './FloorPanel';

const index = indexCouncil(findPresetCouncil('strategy-council')!);

const ping: PendingPing = {
  agentId: 'economics',
  reasonInScope: 'MFA rollout has a per-seat cost',
  scopeTag: 'econ.unit-cost',
  severity: 'notable',
  triggeredByAgentId: 'security',
  triggeringMessageId: 'm9',
  seq: 40,
};

function setup(overrides: Partial<FloorPanelProps> = {}) {
  const props: FloorPanelProps = {
    index,
    spotlightAgentId: null,
    pings: [],
    floorOpen: true,
    responding: false,
    speakerId: null,
    onSpotlight: vi.fn(),
    onSend: vi.fn(() => Promise.resolve(true)),
    onInvite: vi.fn(),
    onDismiss: vi.fn(),
    ...overrides,
  };
  render(<FloorPanel {...props} />);
  return { props, user: userEvent.setup() };
}

describe('FloorPanel', () => {
  it('addresses the whole council by default and spotlights a member from the picker', async () => {
    const { props, user } = setup();
    expect(screen.getByTestId('floor-title').textContent).toContain('The floor is yours');
    await user.type(screen.getByTestId('floor-input'), 'Ready to decide?');
    expect(screen.getByTestId('floor-audience').textContent).toContain('the whole council');

    await user.selectOptions(screen.getByLabelText('Spotlight'), 'security');
    expect(props.onSpotlight).toHaveBeenCalledWith('security');
  });

  it('shows the 1-on-1 and ends it', async () => {
    const { props, user } = setup({ spotlightAgentId: 'security' });
    expect(screen.getByTestId('floor-title').textContent).toContain('1-on-1 with Security & Risk');
    await user.click(screen.getByRole('button', { name: 'End 1-on-1' }));
    expect(props.onSpotlight).toHaveBeenCalledWith(null);
  });

  it('autocompletes @mentions with the keyboard and previews who answers', async () => {
    const { user } = setup({ spotlightAgentId: 'security' });
    const input = screen.getByTestId('floor-input');
    await user.type(input, 'What does it cost @eco');
    const list = screen.getByRole('listbox', { name: 'Mention a member' });
    expect(within(list).getAllByRole('option')[0]!.textContent).toContain('Economics & Unit Cost');
    expect(input.getAttribute('aria-expanded')).toBe('true');

    await user.keyboard('{Enter}');
    expect((input as HTMLTextAreaElement).value).toBe('What does it cost @economics ');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByTestId('floor-audience').textContent).toContain(
      'Security & Risk, then Economics & Unit Cost',
    );
  });

  it('does not flag a handle that is still being typed', async () => {
    const { user } = setup();
    await user.type(screen.getByTestId('floor-input'), 'cost? @eco');
    expect(screen.getByTestId('floor-audience').textContent).not.toContain('no member called');
  });

  it('flags handles that match nobody', async () => {
    const { user } = setup();
    await user.type(screen.getByTestId('floor-input'), 'ask @legal{Escape} now');
    expect(screen.getByTestId('floor-audience').textContent).toContain('no member called @legal');
  });

  it('sends on Enter and clears the draft once accepted, keeping it when rejected', async () => {
    const onSend = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { user } = setup({ onSend });
    const input = screen.getByTestId('floor-input');
    await user.type(input, 'First try{Enter}');
    expect(onSend).toHaveBeenCalledWith('First try');
    expect((input as HTMLTextAreaElement).value).toBe('First try');

    await user.type(input, '{Shift>}{Enter}{/Shift}again');
    expect((input as HTMLTextAreaElement).value).toBe('First try\nagain');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenLastCalledWith('First try\nagain');
    expect((input as HTMLTextAreaElement).value).toBe('');
  });

  it('locks the floor while the council answers but still allows dismissing hands', async () => {
    const { props, user } = setup({
      floorOpen: false,
      responding: true,
      speakerId: 'security',
      pings: [ping],
    });
    expect(screen.getByRole('status').textContent).toContain('Security & Risk is answering…');
    expect(screen.getByTestId<HTMLTextAreaElement>('floor-input').disabled).toBe(true);
    expect(screen.getByLabelText<HTMLSelectElement>('Spotlight').disabled).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Invite Economics & Unit Cost to speak',
      }).disabled,
    ).toBe(true);

    await user.click(
      screen.getByRole('button', { name: "Dismiss Economics & Unit Cost's raised hand" }),
    );
    expect(props.onDismiss).toHaveBeenCalledWith('economics');
  });

  it('invites a raised hand once the floor is open', async () => {
    const { props, user } = setup({ pings: [ping] });
    const hand = screen.getByTestId('raised-hand');
    expect(hand.textContent).toContain('MFA rollout has a per-seat cost');
    await user.click(within(hand).getByRole('button', { name: /Invite/ }));
    expect(props.onInvite).toHaveBeenCalledWith('economics');
  });
});
