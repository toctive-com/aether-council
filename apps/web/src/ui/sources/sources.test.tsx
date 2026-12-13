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
import { describe, expect, it } from 'vitest';
import { TranscriptEntryView } from '../transcript/TranscriptEntry';
import { LinkHint } from './LinkHint';
import { SourcesPanel } from './SourcesPanel';
import { linkHint, sourceLookup, sourceOrigin } from './sources';

const council = findPresetCouncil('strategy-council')!;
const index = indexCouncil(council);
const security = index.agent('security')!;
const sub = security.subAgents[0]!;
const tag = security.scope.in[0]!.tag;

/** A session with a link the user sent, a failed link, a found page and citations of them. */
function view(extra: (f: ReturnType<typeof createEventFactory>) => CouncilEvent[] = () => []) {
  const f = createEventFactory();
  return reduceEvents([
    f.emit('session:started', {
      mode: 'problem',
      prompt: 'Read https://docs.example/guide',
      council,
      seed: 1,
      provider: { kind: 'openrouter', webSearch: 'sub_agents' },
    }),
    f.emit('source:added', {
      sourceId: 'src-1',
      url: 'https://docs.example/guide',
      title: 'The guide',
      text: 'Step one: enable MFA.',
      origin: 'link',
      status: 'read',
      messageId: null,
      foundBy: null,
    }),
    f.emit('source:added', {
      sourceId: 'src-2',
      url: 'https://private.example/x',
      title: '',
      text: '',
      origin: 'link',
      status: 'failed',
      error: 'The page was not found (404)',
      messageId: null,
      foundBy: null,
    }),
    f.emit('subagent:working', {
      councilAgentId: 'security',
      subAgentId: sub.id,
      taskSummary: sub.task,
    }),
    f.emit('source:added', {
      sourceId: 'src-3',
      url: 'https://news.example/mfa',
      title: 'MFA news',
      text: '',
      origin: 'search',
      status: 'read',
      messageId: null,
      foundBy: { councilAgentId: 'security', subAgentId: sub.id },
    }),
    f.emit('subagent:completed', {
      councilAgentId: 'security',
      subAgentId: sub.id,
      findingSummary: 'MFA is expected.',
      severity: 'notable',
      sourceIds: ['src-3'],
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
        {
          text: 'The guide says to enable MFA.',
          scopeTag: tag,
          citationsToSubAgents: [],
          citationsToSources: ['src-1', 'src-3'],
        },
      ]),
    ),
    f.emit('agent:speaking_end', { councilAgentId: 'security', messageId: 'msg-1' }),
    ...extra(f),
  ])!;
}

const entryProps = (v: SessionView) => ({
  council: index,
  sources: sourceLookup(v.sources),
  replyToName: null,
  replyTargetVisible: false,
  highlighted: false,
  onSelectAgent: () => {},
  onJumpTo: () => {},
});

describe('source helpers', () => {
  it('says where a source came from', () => {
    const v = view();
    expect(v.sources.map((s) => sourceOrigin(s, index))).toEqual([
      'Link in your prompt',
      'Link in your prompt',
      `Found by ${security.name}’s ${sub.name}`,
    ]);
  });

  it('hints what happens to the links in a draft', () => {
    expect(linkHint('no links here', true)).toBeNull();
    expect(linkHint('see https://a.example/x', true)).toBe(
      'The page behind this link will be read and shared with the council.',
    );
    expect(linkHint('https://a.example/1 and https://a.example/2', true)).toContain(
      'these 2 links',
    );
    const many = Array.from({ length: 7 }, (_, i) => `https://a.example/${i}`).join(' ');
    expect(linkHint(many, true)).toBe(
      'The first 5 of these 7 links will be read and shared with the council.',
    );
    expect(linkHint('see https://a.example/x', false)).toBe(
      'Links are read only in sessions you start while signed in.',
    );
  });

  it('shows the hint only when the composer knows whether links are read', () => {
    const { rerender } = render(<LinkHint text="https://a.example/" readsLinks={undefined} />);
    expect(screen.queryByTestId('link-hint')).toBeNull();
    rerender(<LinkHint text="https://a.example/" readsLinks />);
    expect(screen.getByTestId('link-hint').textContent).toContain('will be read');
  });
});

describe('SourcesPanel', () => {
  it('lists each source with its link, origin, text and failures', async () => {
    const v = view();
    render(<SourcesPanel sources={v.sources} index={index} />);
    const panel = screen.getByTestId('sources-panel');
    expect(panel.textContent).toContain('2 links you sent · 1 page found by web search');
    const rows = within(panel).getAllByTestId('source');
    expect(rows.map((r) => r.getAttribute('data-source-id'))).toEqual(['src-1', 'src-2', 'src-3']);

    const link = within(rows[0]!).getByRole('link', { name: 'The guide' });
    expect(link.getAttribute('href')).toBe('https://docs.example/guide');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    await userEvent.click(within(rows[0]!).getByText('What the agents read'));
    expect(rows[0]!.textContent).toContain('Step one: enable MFA.');

    expect(rows[1]!.getAttribute('data-status')).toBe('failed');
    expect(rows[1]!.textContent).toContain('Could not be read: The page was not found (404)');
    // A failed read has no title: its address names it.
    expect(within(rows[1]!).getByRole('link').textContent).toBe('private.example/x');
    expect(rows[2]!.textContent).toContain('The search returned no text for this page.');
  });

  it('shows the first sources and the rest on request', async () => {
    const v = view((f) =>
      Array.from({ length: 9 }, (_, i) =>
        f.emit('source:added', {
          sourceId: `src-${i + 4}`,
          url: `https://more.example/${i}`,
          title: `More ${i}`,
          text: 'x',
          origin: 'link',
          status: 'read',
          messageId: null,
          foundBy: null,
        }),
      ),
    );
    render(<SourcesPanel sources={v.sources} index={index} />);
    expect(screen.getAllByTestId('source')).toHaveLength(8);
    await userEvent.click(screen.getByRole('button', { name: 'Show all 12' }));
    expect(screen.getAllByTestId('source')).toHaveLength(12);
  });
});

describe('source chips', () => {
  it('link a claim and a finding to the pages they cite', () => {
    const v = view();
    const [finding, message] = v.transcript;
    const { rerender } = render(<TranscriptEntryView {...entryProps(v)} entry={message!} />);
    const chips = screen.getAllByTestId('source-chip');
    expect(chips.map((c) => c.getAttribute('data-source-id'))).toEqual(['src-1', 'src-3']);
    expect(chips[0]!.getAttribute('href')).toBe('https://docs.example/guide');
    expect(chips[0]!.textContent).toBe('src-1The guide');

    rerender(<TranscriptEntryView {...entryProps(v)} entry={finding!} />);
    expect(screen.getByTestId('source-chip').getAttribute('href')).toBe('https://news.example/mfa');
  });
});
