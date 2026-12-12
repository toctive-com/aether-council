import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ModeSwitcher } from './ModeSwitcher';
import { PacingControls } from './PacingControls';

describe('ModeSwitcher', () => {
  it('selects modes by click and arrow keys', async () => {
    const onChange = vi.fn();
    render(<ModeSwitcher value="problem" onChange={onChange} />);
    expect(screen.getByRole('radio', { name: 'Problem Analysis' })).toHaveProperty(
      'ariaChecked',
      'true',
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Goal & Execution Plan' }));
    expect(onChange).toHaveBeenLastCalledWith('goal');
    screen.getByRole('radio', { name: 'Problem Analysis' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('debate');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Open Debate' }));
    await userEvent.keyboard('{ArrowLeft}');
    expect(onChange).toHaveBeenLastCalledWith('problem');
  });
});

describe('PacingControls', () => {
  it('changes speed, pauses and steps', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <PacingControls speed={1} paused={false} enabled onChange={onChange} />,
    );
    expect(screen.getByRole('button', { name: 'Step' })).toHaveProperty('disabled', true);
    await userEvent.click(screen.getByRole('button', { name: '1.5x' }));
    expect(onChange).toHaveBeenLastCalledWith({ speed: 1.5 });
    await userEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(onChange).toHaveBeenLastCalledWith({ paused: true });

    rerender(<PacingControls speed={1.5} paused enabled onChange={onChange} />);
    expect(screen.getByRole('button', { name: '1.5x' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Step' }));
    expect(onChange).toHaveBeenLastCalledWith({ step: true });
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(onChange).toHaveBeenLastCalledWith({ paused: false });
  });

  it('disables everything when the session cannot change', () => {
    render(<PacingControls speed={1} paused={false} enabled={false} onChange={vi.fn()} />);
    for (const button of screen.getAllByRole('button'))
      expect(button).toHaveProperty('disabled', true);
  });
});
