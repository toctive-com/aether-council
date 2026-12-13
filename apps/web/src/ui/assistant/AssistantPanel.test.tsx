import { DEMO_COMMANDS } from '@aether/shared';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as api from '../../net/api';
import { ApiRequestError } from '../../net/api';
import { conversation, message, proposal } from './assistant.fixtures';
import { AssistantButton } from './AssistantButton';
import { AssistantHost } from './AssistantHost';
import {
  CONVERSATION_STORAGE_KEY,
  resetAssistantStore,
  useAssistantStore,
} from './assistant-store';
import { invalidate, routerAuth, setLocation } from './router.mock';

const mocked = vi.hoisted(() => ({
  status: vi.fn(),
  listConversations: vi.fn(),
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  deleteConversation: vi.fn(),
  sendMessage: vi.fn(),
  confirmProposal: vi.fn(),
  rejectProposal: vi.fn(),
}));

vi.mock('../../net/api', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  assistantApi: mocked,
}));
vi.mock('@tanstack/react-router', async () => (await import('./router.mock')).routerMock);

beforeEach(() => {
  for (const fn of Object.values(mocked)) fn.mockReset();
  mocked.status.mockResolvedValue({ brain: 'rules', provider: 'mock', model: null });
  mocked.createConversation.mockResolvedValue(conversation());
  invalidate.mockClear();
  localStorage.clear();
  resetAssistantStore();
  setLocation('/');
  routerAuth.user = SIGNED_IN;
});

const SIGNED_IN = routerAuth.user;

function renderApp() {
  render(
    <>
      <AssistantButton />
      <AssistantHost />
    </>,
  );
  return screen.getByRole<HTMLButtonElement>('button', { name: 'Assistant' });
}

async function openPanel() {
  const button = renderApp();
  await userEvent.click(button);
  const panel = await screen.findByRole('dialog', { name: 'Assistant' });
  return {
    button,
    panel,
    textarea: within(panel).getByRole('textbox', { name: 'Message the assistant' }),
  };
}

const reply = (text: string, extra: Partial<Parameters<typeof message>[0]> = {}) =>
  message({ seq: 2, role: 'assistant', text, ...extra });

describe('assistant panel', () => {
  it('opens from the header button, focuses the composer, and Escape closes it', async () => {
    const { button, panel, textarea } = await openPanel();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.getAttribute('aria-modal')).toBe('false');
    expect(document.activeElement).toBe(textarea);

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('is modal on phones: the page behind becomes inert until it closes', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      const { button, panel } = await openPanel();
      expect(panel.getAttribute('aria-modal')).toBe('true');
      expect(panel.closest('[inert]')).toBeNull();
      expect(button.closest('[inert]')).not.toBeNull();

      await userEvent.keyboard('{Escape}');
      expect(document.querySelector('[inert]')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('toggles with Ctrl+K', async () => {
    renderApp();
    await userEvent.keyboard('{Control>}k{/Control}');
    expect(await screen.findByRole('dialog', { name: 'Assistant' })).toBeTruthy();
    await userEvent.keyboard('{Control>}k{/Control}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows demo mode and its commands', async () => {
    const { panel } = await openPanel();
    const badge = await within(panel).findByText('Demo mode · fixed commands');
    await userEvent.click(badge);
    expect(
      within(panel).getByText('create a council called X with members A, B and C'),
    ).toBeTruthy();
    // The list is the shared, canonical one the server's interpreter is tested against.
    const items = within(panel)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    for (const command of DEMO_COMMANDS) {
      expect(items).toContain(command.examples.join(' · '));
    }
    // Escape closes the popover first, then the panel.
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });

  it('sends a suggestion with the page context', async () => {
    setLocation('/councils/strategy-council');
    mocked.sendMessage.mockResolvedValue({
      messages: [
        message({ text: 'add a member Compliance to this council' }),
        reply('Here it is.'),
      ],
      proposals: [],
    });
    const { panel } = await openPanel();
    const suggestions = within(panel).getByRole('list', { name: 'Suggestions' });
    await userEvent.click(
      within(suggestions).getByRole('button', { name: 'add a member Compliance to this council' }),
    );
    expect(mocked.sendMessage).toHaveBeenCalledWith('c1', {
      text: 'add a member Compliance to this council',
      context: { route: '/councils/strategy-council', councilId: 'strategy-council' },
    });
    expect(await within(panel).findByText('Here it is.')).toBeTruthy();
    expect(within(panel).queryByRole('list', { name: 'Suggestions' })).toBeNull();
  });

  it('sends on Enter and breaks the line on Shift+Enter', async () => {
    mocked.sendMessage.mockResolvedValue({ messages: [message(), reply('ok')], proposals: [] });
    const { textarea } = await openPanel();
    await userEvent.type(textarea, 'list{Shift>}{Enter}{/Shift}councils');
    expect((textarea as HTMLTextAreaElement).value).toBe('list\ncouncils');
    expect(mocked.sendMessage).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(mocked.sendMessage).toHaveBeenCalledWith('c1', {
      text: 'list\ncouncils',
      context: { route: '/' },
    });
    expect((textarea as HTMLTextAreaElement).value).toBe('');
  });

  it('shows the working state while the reply is on its way', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocked.sendMessage.mockReturnValue(new Promise((r) => (resolve = r)));
    const { panel, textarea } = await openPanel();
    await userEvent.type(textarea, 'list councils{Enter}');
    expect(within(panel).getByTestId('assistant-working').textContent).toContain('Working…');
    const log = within(panel).getByRole('log', { name: 'Assistant conversation' });
    expect(within(log).getByText('list councils')).toBeTruthy(); // the pending message
    await userEvent.type(textarea, 'next');
    expect((textarea as HTMLTextAreaElement).value).toBe('next');
    expect(within(panel).getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(
      true,
    );

    await act(async () => {
      resolve({
        messages: [
          message(),
          reply('I found 2 councils:\n• Strategy Council\n• Design Council', {
            trace: [{ tool: 'list_councils', ok: true, summary: 'Looked up 2 councils' }],
          }),
        ],
        proposals: [],
      });
      await Promise.resolve();
    });
    expect(within(panel).queryByTestId('assistant-working')).toBeNull();
    const trace = within(panel).getByTestId('assistant-trace');
    expect(trace.textContent).toContain('Looked up 2 councils');
    expect(trace.dataset.ok).toBe('true');
    const bubble = within(panel).getByText('I found 2 councils:').parentElement as HTMLElement;
    expect(
      within(bubble)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['•Strategy Council', '•Design Council']);
    expect(within(panel).getByTestId('assistant-announcer').textContent).toContain(
      'Assistant: I found 2 councils:',
    );
  });

  it('shows a retryable error when the message does not go through', async () => {
    mocked.sendMessage.mockRejectedValueOnce(
      new ApiRequestError(0, 'NETWORK_ERROR', 'The council server is unreachable. Is it running?'),
    );
    const { panel, textarea } = await openPanel();
    await userEvent.type(textarea, 'hello{Enter}');
    const alert = await within(panel).findByRole('alert');
    expect(alert.textContent).toContain('The council server is unreachable. Is it running?');
    expect(within(panel).getByText('Not sent')).toBeTruthy();

    mocked.sendMessage.mockResolvedValue({
      messages: [message({ text: 'hello' }), reply('Hi!')],
      proposals: [],
    });
    await userEvent.click(within(alert).getByRole('button', { name: 'Resend' }));
    expect(await within(panel).findByText('Hi!')).toBeTruthy();
    expect(within(panel).queryByRole('alert')).toBeNull();
    expect(within(panel).queryByText('Not sent')).toBeNull();
  });

  it('confirms a proposal, reloads the conversation and refreshes the page data', async () => {
    localStorage.setItem(CONVERSATION_STORAGE_KEY, 'c1');
    const pending = proposal();
    mocked.getConversation.mockResolvedValueOnce(
      conversation({
        messages: [
          message({ text: 'create…' }),
          reply('Here is the proposal.', { proposalId: 'p1' }),
        ],
        proposals: [pending],
      }),
    );
    const applied = proposal({
      status: 'applied',
      councilId: 'legal-review',
      result: { councilId: 'legal-review' },
    });
    mocked.confirmProposal.mockResolvedValue(applied);
    mocked.getConversation.mockResolvedValue(
      conversation({
        messages: [
          message({ text: 'create…' }),
          reply('Here is the proposal.', { proposalId: 'p1' }),
          message({
            seq: 3,
            role: 'assistant',
            text: 'Created council “Legal Review”.',
            proposalId: 'p1',
          }),
        ],
        proposals: [applied],
      }),
    );

    const { panel } = await openPanel();
    const card = await within(panel).findByRole('article', { name: pending.summary });
    await userEvent.click(within(card).getByRole('button', { name: 'Confirm' }));
    expect(mocked.confirmProposal).toHaveBeenCalledWith('p1');
    expect(await within(panel).findByText('Created council “Legal Review”.')).toBeTruthy();
    // One card, under the message that proposed it.
    expect(within(panel).getAllByTestId('proposal-card')).toHaveLength(1);
    expect(within(panel).getByTestId('proposal-card').dataset.status).toBe('applied');
    expect(invalidate).toHaveBeenCalledOnce();
    expect(useAssistantStore.getState().decidingId).toBeNull();
  });

  it('starts a new conversation', async () => {
    localStorage.setItem(CONVERSATION_STORAGE_KEY, 'c1');
    mocked.getConversation.mockResolvedValue(
      conversation({ messages: [message({ text: 'old question' })] }),
    );
    const { panel } = await openPanel();
    expect(await within(panel).findByText('old question')).toBeTruthy();
    await userEvent.click(within(panel).getByRole('button', { name: 'New conversation' }));
    expect(within(panel).queryByText('old question')).toBeNull();
    expect(within(panel).getByRole('list', { name: 'Suggestions' })).toBeTruthy();
    expect(localStorage.getItem(CONVERSATION_STORAGE_KEY)).toBeNull();
  });

  it('is not offered on the full assistant page', () => {
    setLocation('/assistant');
    useAssistantStore.setState({ open: true });
    render(
      <>
        <AssistantButton />
        <AssistantHost />
      </>,
    );
    expect(screen.queryByRole('button', { name: 'Assistant' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks guests to sign in instead of loading conversations', async () => {
    routerAuth.user = null;
    localStorage.setItem(CONVERSATION_STORAGE_KEY, 'c1');
    setLocation('/councils');
    const { panel } = await openGuestPanel();
    const signIn = within(panel).getByRole('link', { name: 'Sign in' });
    expect(signIn.getAttribute('href')).toBe('/login');
    expect(document.activeElement).toBe(signIn);
    expect(within(panel).queryByRole('textbox')).toBeNull();
    expect(mocked.getConversation).not.toHaveBeenCalled();
  });
});

async function openGuestPanel() {
  await userEvent.click(renderApp());
  return { panel: await screen.findByRole('dialog', { name: 'Assistant' }) };
}
