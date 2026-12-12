import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as api from '../../net/api';
import { ApiRequestError } from '../../net/api';
import { PromptComposer } from './PromptComposer';
import { SAMPLE_PROMPTS } from './samples';

const navigate = vi.fn(() => Promise.resolve());
const createSession = vi.fn();

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
vi.mock('../../net/api', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  createSession: (...args: unknown[]) => createSession(...args) as unknown,
}));

beforeEach(() => {
  navigate.mockClear();
  createSession.mockReset();
});

function renderComposer(onModeChange = vi.fn()) {
  render(
    <PromptComposer
      councilId="strategy-council"
      councilName="Strategy Council"
      mode="problem"
      onModeChange={onModeChange}
    />,
  );
  return {
    onModeChange,
    textarea: screen.getByRole('textbox', { name: 'Prompt for the Strategy Council' }),
  };
}

describe('PromptComposer', () => {
  it('fills a sample prompt and switches to its mode', async () => {
    const { onModeChange, textarea } = renderComposer();
    await userEvent.click(screen.getByRole('button', { name: 'Pricing debate' }));
    expect(onModeChange).toHaveBeenCalledWith('debate');
    expect((textarea as HTMLTextAreaElement).value).toBe(SAMPLE_PROMPTS[1]!.text);
  });

  it('convenes the council and opens the session', async () => {
    createSession.mockResolvedValue({ session: { id: 'sess-9' } });
    const { textarea } = renderComposer();
    expect(screen.getByRole('button', { name: /Convene/ })).toHaveProperty('disabled', true);
    await userEvent.type(textarea, '  Should we rebuild checkout?  ');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Start paused' }));
    await userEvent.click(screen.getByRole('button', { name: 'Convene · Problem Analysis' }));
    expect(createSession).toHaveBeenCalledWith({
      councilId: 'strategy-council',
      mode: 'problem',
      prompt: 'Should we rebuild checkout?',
      pacing: { paused: true },
    });
    expect(navigate).toHaveBeenCalledWith({
      to: '/sessions/$sessionId',
      params: { sessionId: 'sess-9' },
    });
  });

  it('submits with Ctrl+Enter', async () => {
    createSession.mockResolvedValue({ session: { id: 's' } });
    const { textarea } = renderComposer();
    await userEvent.type(textarea, 'Go{Control>}{Enter}{/Control}');
    expect(createSession).toHaveBeenCalledOnce();
  });

  it('shows the server’s explanation when the council cannot be convened', async () => {
    createSession.mockRejectedValue(
      new ApiRequestError(404, 'COUNCIL_NOT_FOUND', 'No council "gone"', []),
    );
    const { textarea } = renderComposer();
    await userEvent.type(textarea, 'x');
    await userEvent.click(screen.getByRole('button', { name: /Convene/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('No council "gone"');
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Convene/ })).toHaveProperty('disabled', false);
  });
});
