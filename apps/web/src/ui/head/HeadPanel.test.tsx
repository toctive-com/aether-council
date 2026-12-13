import {
  buildAgentMessagePayload,
  findPresetCouncil,
  indexCouncil,
  reduceEvents,
  type CouncilEvent,
  type SessionView,
} from '@aether/shared';
import { createEventFactory } from '@aether/shared/testing';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../../net/api';
import { SummaryPanel } from '../summary/SummaryPanel';
import { TranscriptEntryView } from '../transcript/TranscriptEntry';
import { splitCitations } from './citations';
import { HeadPanel } from './HeadPanel';
import { HEAD_QUICK_PROMPTS } from './citations';

const council = findPresetCouncil('strategy-council')!;
const index = indexCouncil(council);

/** A session with one Security message, and whatever Head events `extra` adds. */
function viewWith(
  extra: (f: ReturnType<typeof createEventFactory>) => CouncilEvent[] = () => [],
  options: { name?: string; provider?: 'mock' | 'openrouter' } = {},
): SessionView {
  const f = createEventFactory();
  const tag = index.agent('security')!.scope.in[0]!.tag;
  return reduceEvents([
    f.emit('session:started', {
      mode: 'debate',
      prompt: 'Should we rebuild checkout?',
      council: options.name ? { ...council, head: { name: options.name } } : council,
      seed: 7,
      provider: { kind: options.provider ?? 'mock' },
    }),
    f.emit('agent:speaking_start', {
      councilAgentId: 'security',
      messageId: 'msg-1',
      turnKind: 'position',
      isSpotlightDiscussion: false,
    }),
    f.emit(
      'agent:message',
      buildAgentMessagePayload('security', 'msg-1', [
        { text: 'Add a review gate.', scopeTag: tag, citationsToSubAgents: [] },
      ]),
    ),
    f.emit('agent:speaking_end', { councilAgentId: 'security', messageId: 'msg-1' }),
    ...extra(f),
  ])!;
}

const answered = (f: ReturnType<typeof createEventFactory>) => [
  f.emit('head:asked', { messageId: 'msg-2', text: 'Summarise so far' }),
  f.emit('head:replied', {
    messageId: 'msg-3',
    replyTo: 'msg-2',
    text: 'Security wants a review gate [msg-1]. Unknown [msg-99].',
    citations: ['msg-1'],
    kind: 'summary',
  }),
];

describe('splitCitations', () => {
  it('finds single and grouped message references', () => {
    expect(splitCitations('A [msg-1] b [msg-2, msg-3].')).toEqual([
      { kind: 'text', text: 'A ' },
      { kind: 'citation', messageId: 'msg-1' },
      { kind: 'text', text: ' b ' },
      { kind: 'citation', messageId: 'msg-2' },
      { kind: 'citation', messageId: 'msg-3' },
      { kind: 'text', text: '.' },
    ]);
    expect(splitCitations('no refs [here]')).toEqual([{ kind: 'text', text: 'no refs [here]' }]);
  });

  it('tells source ids apart from message ids', () => {
    expect(splitCitations('Read [src-2, msg-4].')).toEqual([
      { kind: 'text', text: 'Read ' },
      { kind: 'source', sourceId: 'src-2' },
      { kind: 'citation', messageId: 'msg-4' },
      { kind: 'text', text: '.' },
    ]);
  });
});

describe('HeadPanel', () => {
  it('shows the chat with linked citations; unknown ids stay plain text', async () => {
    const onShowMessage = vi.fn();
    render(<HeadPanel view={viewWith(answered)} index={index} onShowMessage={onShowMessage} />);
    const panel = screen.getByTestId('head-panel');
    expect(within(panel).getByRole('heading', { name: 'Head of Council' })).toBeTruthy();
    const log = within(panel).getByRole('log', { name: 'Chat with Head of Council' });
    const [question, reply] = within(log).getAllByTestId('head-message');
    expect(question?.getAttribute('data-role')).toBe('user');
    expect(reply?.getAttribute('data-kind')).toBe('summary');
    expect(reply?.textContent).toContain('Summary');
    expect(reply?.textContent).toContain('Unknown [msg-99].');

    const links = within(reply!).getAllByTestId('head-citation');
    // Linked once: inline in the text, not again as a source chip.
    expect(links.map((l) => l.textContent)).toEqual(['Security & Risk']);
    expect(within(reply!).queryByRole('list', { name: 'Cited messages' })).toBeNull();
    await userEvent.click(links[0]!);
    expect(onShowMessage).toHaveBeenCalledWith('msg-1');
    // Read-only: no composer.
    expect(within(panel).queryByTestId('head-input')).toBeNull();
  });

  it('renders nothing read-only without a chat', () => {
    const { container } = render(
      <HeadPanel view={viewWith()} index={index} onShowMessage={() => {}} />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('asks with Enter or a suggestion, and clears the draft once sent', async () => {
    const onAsk = vi.fn(() => Promise.resolve());
    render(
      <HeadPanel
        view={viewWith(() => [], { name: 'Chief of Staff', provider: 'openrouter' })}
        index={index}
        onAsk={onAsk}
        onShowMessage={() => {}}
      />,
    );
    const input = screen.getByRole('textbox', { name: 'Message Chief of Staff' });
    await userEvent.type(input, 'Who is blocking the launch?{Enter}');
    expect(onAsk).toHaveBeenCalledWith('Who is blocking the launch?');
    expect((input as HTMLTextAreaElement).value).toBe('');
    await userEvent.click(screen.getByRole('button', { name: HEAD_QUICK_PROMPTS[1]! }));
    expect(onAsk).toHaveBeenLastCalledWith(HEAD_QUICK_PROMPTS[1]);
    expect(screen.getByText('Enter to send · Shift+Enter for a new line')).toBeTruthy();
  });

  it('keeps the draft and shows why when the server refuses', async () => {
    const onAsk = vi.fn(() =>
      Promise.reject(
        new ApiRequestError(
          409,
          'HEAD_BUSY',
          'Head of Council is still working on your last question',
        ),
      ),
    );
    render(<HeadPanel view={viewWith()} index={index} onAsk={onAsk} onShowMessage={() => {}} />);
    const input = screen.getByTestId('head-input');
    await userEvent.type(input, 'summarise{Enter}');
    expect((await screen.findByRole('alert')).textContent).toMatch(/still working on your last/);
    expect((input as HTMLTextAreaElement).value).toBe('summarise');
    expect(screen.queryByText(/Demo mode: fixed requests only/)).toBeNull();
  });

  it('holds sending while the Head works but keeps the box (and focus) usable', async () => {
    const working = viewWith((f) => [
      f.emit('head:asked', { messageId: 'msg-2', text: 'Ask everyone about risk' }),
      f.emit('head:working', { working: true }),
    ]);
    const onAsk = vi.fn();
    render(<HeadPanel view={working} index={index} onAsk={onAsk} onShowMessage={() => {}} />);
    expect(screen.getByTestId('head-working')?.textContent).toContain('Working…');
    const input = screen.getByTestId<HTMLTextAreaElement>('head-input');
    expect(input.disabled).toBe(false);
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toMatch(
      /is working; you can send once it has answered/,
    );
    await userEvent.type(input, 'next question{Enter}');
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('next question');
    expect(onAsk).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ask' }).disabled).toBe(true);
    for (const prompt of HEAD_QUICK_PROMPTS)
      expect(screen.getByRole<HTMLButtonElement>('button', { name: prompt }).disabled).toBe(true);
  });

  it('shows demo-mode guidance on the demo engine', () => {
    render(<HeadPanel view={viewWith()} index={index} onAsk={vi.fn()} onShowMessage={() => {}} />);
    expect(screen.getByText(/Demo mode: fixed requests only/)).toBeTruthy();
  });
});

describe('the Head in the transcript and the summary', () => {
  const view = viewWith((f) => [
    f.emit('head:directed', {
      messageId: 'msg-2',
      text: 'Security, how long would the review take?',
      targetAgentIds: ['security'],
    }),
    f.emit('head:acted', { action: 'pause', councilAgentId: null, note: 'Paused the session' }),
    ...answered(f).map((e) => ({ ...e })),
  ]);

  it('links the pages a reply cites, inline and as chips', () => {
    const view = viewWith((f) => [
      f.emit('source:added', {
        sourceId: 'src-1',
        url: 'https://docs.example/guide',
        title: 'The guide',
        text: 'Text',
        origin: 'link',
        status: 'read',
        messageId: null,
        foundBy: null,
      }),
      f.emit('head:asked', { messageId: 'msg-2', text: 'What do the links say?' }),
      f.emit('head:replied', {
        messageId: 'msg-3',
        replyTo: 'msg-2',
        text: 'The guide asks for MFA [src-1].',
        citations: ['src-1', 'msg-1'],
        kind: 'answer',
      }),
    ]);
    render(<HeadPanel view={view} index={index} onShowMessage={() => {}} />);
    const reply = screen.getAllByTestId('head-message')[1]!;
    const chips = within(reply).getAllByTestId('source-chip');
    // Cited inline, so not repeated as a chip; the message citation stays a button.
    expect(chips).toHaveLength(1);
    expect(chips[0]!.getAttribute('href')).toBe('https://docs.example/guide');
    expect(
      within(reply)
        .getAllByTestId('head-citation')
        .map((b) => b.textContent),
    ).toEqual(['Security & Risk']);
  });

  it('renders directives and actions with the Head’s name', () => {
    const [directive, action] = view.transcript.slice(1);
    const props = {
      council: index,
      sources: new Map(),
      replyToName: null,
      replyTargetVisible: false,
      highlighted: false,
      onSelectAgent: () => {},
      onJumpTo: () => {},
    };
    const { rerender } = render(<TranscriptEntryView {...props} entry={directive!} />);
    const entry = screen.getByTestId('transcript-entry');
    expect(entry?.getAttribute('data-kind')).toBe('head_directive');
    expect(entry?.getAttribute('data-message-id')).toBe('msg-2');
    expect(entry?.textContent).toContain('Head of Council→to Security & Risk');
    expect(entry?.textContent).toContain('Security, how long would the review take?');
    rerender(<TranscriptEntryView {...props} entry={action!} />);
    expect(screen.getByTestId('transcript-entry')?.textContent).toContain(
      'Head of Council: Paused the session',
    );
  });
});

describe('SummaryPanel with a Head summary', () => {
  it('shows the latest Head summary first, with links to its citations', async () => {
    const view = viewWith(answered);
    const onShowMessage = vi.fn();
    render(
      <SummaryPanel
        summary={{ sections: [], chair: [{ text: 'Security leads.', messageIds: ['msg-1'] }] }}
        index={index}
        view={view}
        onShowMessage={onShowMessage}
        headSummary={{ name: 'Head of Council', summary: view.head.latestSummary! }}
      />,
    );
    const block = screen.getByTestId('summary-head');
    expect(block?.textContent).toContain('Latest from Head of Council');
    await userEvent.click(within(block).getByRole('button', { name: 'Security & Risk' }));
    expect(onShowMessage).toHaveBeenCalledWith('msg-1');
  });
});
