import {
  findPresetCouncil,
  formatDeferralLine,
  reduceEvents,
  SESSION_ARCHIVE_VERSION,
  type CouncilEvent,
  type SessionMode,
  type SessionView,
} from '@aether/shared';
import { createEventFactory } from '@aether/shared/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { MockCouncilEngine } from '../../../mock/mock-engine.js';
import { createInstantClock } from '../../../orchestrator/clock.js';
import { CouncilSession } from '../../../orchestrator/council-session.js';
import type { LinkReader } from '../../../web/link-reader.js';
import {
  buildHtmlPayload,
  parseSessionArchive,
  renderHtmlTranscript,
  renderJsonExport,
  renderMarkdownReport,
  type ExportInput,
} from './index.js';

const council = findPresetCouncil('strategy-council')!;
const PROMPT = 'Should we rebuild our checkout as microservices before Black Friday?';
const SPOTLIGHT_QUESTION =
  'Should we add a review gate and MFA on admin login before the launch date?';
const EXPORTED_AT = '2026-12-12T12:00:00.000Z';
const MODES: readonly SessionMode[] = ['problem', 'debate', 'goal'];

async function runSession(
  mode: SessionMode,
  options: { prompt?: string; spotlight?: boolean; linkReader?: LinkReader } = {},
): Promise<ExportInput> {
  const session = new CouncilSession({
    ...(options.linkReader ? { linkReader: options.linkReader } : {}),
    council,
    mode,
    prompt: options.prompt ?? PROMPT,
    engine: new MockCouncilEngine(),
    sessionId: 'sess-1',
    seed: 42,
    clock: createInstantClock(),
    timing: { tokenDelayMs: 0, subAgentDelayMs: 0, turnGapMs: 0 },
  });
  await session.start();
  if (options.spotlight) {
    session.spotlight('security');
    await session.sendUserMessage(SPOTLIGHT_QUESTION);
  }
  return {
    view: session.view,
    events: session.events(),
    exportedAt: EXPORTED_AT,
    status: session.status,
  };
}

/** Pulls the embedded JSON back out of the HTML transcript. */
function embeddedData(html: string): unknown {
  const match = /<script type="application\/json" id="session-data">([\s\S]*?)<\/script>/.exec(
    html,
  );
  expect(match).not.toBeNull();
  return JSON.parse(match![1]!);
}

/** A deep, mutable copy of a view, for crafting edge cases. */
function cloneView(view: SessionView): SessionView {
  return structuredClone<SessionView>(view);
}

const sessions = new Map<SessionMode, ExportInput>();

beforeAll(async () => {
  for (const mode of MODES) {
    sessions.set(mode, await runSession(mode, { spotlight: mode === 'debate' }));
  }
});

const input = (mode: SessionMode) => sessions.get(mode)!;

describe('fixtures', () => {
  it('cover pings, challenges, deferrals, findings, a plan and summaries', () => {
    const debate = input('debate').view.transcript.map((e) => e.kind);
    expect(debate).toContain('ping');
    expect(debate).toContain('challenge');
    expect(debate).toContain('finding');
    expect(input('goal').view.plan).not.toBeNull();
    expect(input('problem').view.summary).not.toBeNull();
  });
});

describe('renderJsonExport', () => {
  it.each(MODES)('round-trips a %s session through parseSessionArchive', (mode) => {
    const source = input(mode);
    const text = renderJsonExport(source);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toContain('\n  "format": "aether-council-session"');

    const archive = parseSessionArchive(text);
    expect(archive).toEqual(JSON.parse(text));
    expect(archive.format).toBe('aether-council-session');
    expect(archive.version).toBe(SESSION_ARCHIVE_VERSION);
    expect(archive.exportedAt).toBe(EXPORTED_AT);
    expect(archive.events).toHaveLength(source.events.length);
    expect(archive.session).toEqual({
      id: 'sess-1',
      mode,
      prompt: PROMPT,
      seed: 42,
      startedAt: source.view.startedAt,
      status: source.status,
      provider: { kind: 'mock' },
      councilId: 'strategy-council',
      councilName: council.name,
    });
    // The archive is enough to rebuild the session view for replay.
    expect(reduceEvents(archive.events)!.transcript).toEqual(source.view.transcript);
  });

  it('rejects text that is not JSON', () => {
    expect(() => parseSessionArchive('{nope')).toThrow(/^Invalid session archive: not valid JSON/);
  });

  it('rejects archives with a wrong format, missing fields or a malformed event', () => {
    const archive = JSON.parse(renderJsonExport(input('problem'))) as Record<string, unknown>;
    expect(() => parseSessionArchive(JSON.stringify({ ...archive, format: 'other' }))).toThrow(
      /Invalid session archive: format: /,
    );
    const { session: _session, ...noSession } = archive;
    expect(() => parseSessionArchive(JSON.stringify(noSession))).toThrow(/session: /);

    const events = structuredClone(archive.events) as { type: string }[];
    events[3] = { ...events[3]!, type: 'agent:unknown' };
    expect(() => parseSessionArchive(JSON.stringify({ ...archive, events }))).toThrow(
      /events\.3\.type/,
    );
  });

  it('rejects event logs that cannot be replayed', () => {
    const archive = JSON.parse(renderJsonExport(input('problem'))) as { events: unknown[] };
    const reversed = { ...archive, events: [...archive.events].reverse() };
    expect(() => parseSessionArchive(JSON.stringify(reversed))).toThrow(
      /first event must be session:started/,
    );
    expect(() => parseSessionArchive(JSON.stringify({ ...archive, events: [] }))).toThrow(
      /at least the session:started event/,
    );
  });

  it('validates hand-built archives from the event factory', () => {
    const f = createEventFactory('sess-x');
    const started = f.emit('session:started', {
      mode: 'problem',
      prompt: 'Tiny',
      council,
      seed: 1,
      provider: { kind: 'mock' },
    });
    const view = reduceEvents([started])!;
    const text = renderJsonExport({
      view,
      events: [started],
      exportedAt: EXPORTED_AT,
      status: 'idle',
    });
    expect(parseSessionArchive(text).events).toEqual([started]);
  });
});

describe('renderMarkdownReport', () => {
  it.each(MODES)('has the expected structure for a %s session', (mode) => {
    const md = renderMarkdownReport(input(mode));
    const headings = md.split('\n').filter((l) => /^#{1,2} /.test(l));
    const expected = [
      `# ${council.name}: ${{ problem: 'Problem analysis', debate: 'Open debate', goal: 'Goal & execution plan' }[mode]}`,
      '## Prompt',
      '## Council',
      '## Summary',
      ...(mode === 'goal' ? ['## Execution plan'] : []),
      '## Transcript',
    ];
    expect(headings.slice(0, expected.length)).toEqual(expected);
    expect(md).toContain(`> ${PROMPT}`);
    expect(md).toContain('| Agent | Role | In scope | Sub-agents |');
    expect(md).toContain('- **Session:** `sess-1`');
    expect(md).toContain('- **Provider:** mock');
    for (const agent of council.agents) expect(md).toContain(`| ${agent.name} |`);
    expect(md.endsWith('\n')).toBe(true);
  });

  it.each(MODES)('links every citation in a %s report to an existing anchor', (mode) => {
    const md = renderMarkdownReport(input(mode));
    const anchors = new Set([...md.matchAll(/<a id="([^"]+)"><\/a>/g)].map((m) => m[1]));
    const links = [...md.matchAll(/\[[^\]]+\]\(#([^)]+)\)/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(anchors).toContain(link);
  });

  it('renders the plan only in goal mode, with lanes, critical path and steps', () => {
    for (const mode of ['problem', 'debate'] as const) {
      expect(renderMarkdownReport(input(mode))).not.toContain('## Execution plan');
    }
    const { view } = input('goal');
    const md = renderMarkdownReport(input('goal'));
    expect(md).toContain('| Step | Title | Tag | Depends on | Done when |');
    expect(md).toMatch(/\*\*Critical path:\*\* `[^`]+`( → `[^`]+`)*/);
    for (const lane of view.plan!.lanes) {
      const name = council.agents.find((a) => a.id === lane.ownerAgentId)!.name;
      expect(md).toContain(`### ${name}`);
    }
  });

  it('renders transcript entries in their canonical wording', () => {
    const md = renderMarkdownReport(input('debate'));
    expect(md).toMatch(/\*\*[^*]+\*\* · Position · `[a-z]+\.[a-z-]+`/);
    expect(md).toMatch(/\*\*[^*]+\*\* challenges \*\*[^*]+\*\* on /);
    expect(md).toMatch(/✋ .+ raised a hand \((info|notable|critical)\): /);
    expect(md).toContain('**You** → Security & Risk');
    expect(md).toMatch(/In reply to \[msg-\d+\]\(#msg-\d+\)/);
    expect(md).toMatch(/_Sources: [^_]+_/);
    expect(md).toContain('<details>');
    expect(md).toMatch(/<summary>.+: sub-agent findings \(\d+\)<\/summary>/);
  });

  it('uses formatDeferralLine for deferrals', () => {
    // The mock engine strays onto foreign tags at its default slip rate; the guardrail turns
    // those claims into deferrals.
    const { view } = input('debate');
    const deferral = view.transcript.find((e) => e.kind === 'deferral');
    expect(deferral).toBeDefined();
    const target = council.agents.find((a) => a.id === deferral!.toAgentId)!;
    const md = renderMarkdownReport(input('debate'));
    expect(md).toContain(formatDeferralLine(target.name, deferral!.topic));
  });

  it('leaves no unfilled {placeholder}', () => {
    for (const mode of MODES) {
      expect(renderMarkdownReport(input(mode))).not.toMatch(/\{[A-Za-z_][\w.]*\}/);
    }
  });

  it('escapes pipes and newlines in table cells, and renders the scope audit', () => {
    const view = cloneView(input('problem').view) as {
      -readonly [K in keyof SessionView]: SessionView[K];
    };
    const agent = view.council.agents[0]!;
    (agent as { roleTitle: string }).roleTitle = 'Lead | Ops\nsecond line';
    view.violations = [
      {
        seq: 999,
        agentId: agent.id,
        messageId: 'msg-1',
        attemptedTag: 'fin.budget',
        action: 'dropped',
        detail: 'Claim on a | foreign tag\nwas dropped',
      },
    ];
    const md = renderMarkdownReport({ ...input('problem'), view });
    expect(md).toContain(`| ${agent.name} | Lead \\| Ops second line |`);
    expect(md).toContain('## Scope audit');
    expect(md).toContain('| `fin.budget` | dropped | Claim on a \\| foreign tag was dropped |');
    expect(
      renderMarkdownReport({ ...input('problem'), view: { ...view, violations: [] } }),
    ).not.toContain('## Scope audit');
  });

  it('escapes Markdown and HTML in user-supplied text', () => {
    const view = cloneView(input('problem').view) as { prompt: string } & SessionView;
    view.prompt = '# Heading?\n<script>alert(1)</script> *bold* [x](y)';
    const md = renderMarkdownReport({ ...input('problem'), view });
    expect(md).toContain(
      '> \\# Heading?\n> \\<script\\>alert(1)\\</script\\> \\*bold\\* \\[x\\](y)',
    );
    expect(md).not.toContain('<script>');
  });
});

describe('renderHtmlTranscript', () => {
  it.each(MODES)('is a complete, self-contained document for a %s session', (mode) => {
    const html = renderHtmlTranscript(input(mode));
    expect(html.startsWith('<!doctype html>\n<html lang="en">')).toBe(true);
    expect(html.trimEnd().endsWith('</html>')).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<meta name="viewport"');
    const title = `${council.name}: ${{ problem: 'Problem analysis', debate: 'Open debate', goal: 'Goal &amp; execution plan' }[mode]}`;
    expect(html).toContain(`<title>${title.replace('&amp;', '&amp;')}</title>`);
    expect(html).not.toMatch(/<script[^>]*\ssrc=/i);
    expect(html).not.toMatch(/<link[^>]+rel="stylesheet"[^>]+href="http/i);
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toContain('@media (prefers-color-scheme: dark)');
    expect(html).toContain('@media (prefers-reduced-motion: reduce)');
    // Views toggle with the hidden attribute; component display rules must not override it.
    expect(html).toContain('[hidden] { display: none !important; }');
    expect(html).not.toMatch(/\.innerHTML\s*=/);
  });

  it.each(MODES)('embeds data that parses back exactly for a %s session', (mode) => {
    const source = input(mode);
    const data = embeddedData(renderHtmlTranscript(source)) as ReturnType<typeof buildHtmlPayload>;
    expect(data).toEqual(buildHtmlPayload(source));
    expect(data.session.prompt).toBe(PROMPT);
    expect(data.entries).toHaveLength(source.view.transcript.length);
    expect(data.agents.map((a) => a.color)).toEqual(council.agents.map((a) => a.color));
    expect(data.plan !== null).toBe(mode === 'goal');
    const anchors = new Set(data.entries.map((e) => e.anchor));
    for (const point of data.summary?.chair ?? []) {
      for (const ref of point.refs) expect(anchors).toContain(ref.anchor);
    }
  });

  it('resolves display strings for every entry kind', () => {
    const data = buildHtmlPayload(input('debate'));
    const kinds = new Set(data.entries.map((e) => e.kind));
    expect([...kinds].sort()).toEqual(
      ['agent', 'challenge', 'deferral', 'finding', 'ping', 'user'].sort(),
    );
    const deferral = data.entries.find((e) => e.kind === 'deferral')!;
    expect(deferral.text).toMatch(/^Outside my scope — deferring to .+\.$/);
    const ping = data.entries.find((e) => e.kind === 'ping')!;
    expect(ping.text).toMatch(/^✋ .+ raised a hand \((info|notable|critical)\): /);
    const challenge = data.entries.find((e) => e.kind === 'challenge')!;
    expect(challenge.text).toMatch(/ challenges .+ on /);
    expect(challenge.involves).toHaveLength(2);
    const user = data.entries.find((e) => e.kind === 'user')!;
    expect(user.title).toBe('You → Security & Risk');
  });

  it('marks a message cut short by the end of the session, in both formats', () => {
    const f = createEventFactory('sess-cut');
    const events = [
      f.emit('session:started', {
        mode: 'problem',
        prompt: 'Tiny',
        council,
        seed: 1,
        provider: { kind: 'mock' },
      }),
      f.emit('agent:speaking_start', {
        councilAgentId: 'product',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit('agent:token', { councilAgentId: 'product', messageId: 'm1', delta: 'Half a ' }),
      f.emit('session:completed', {}),
    ];
    const cut: ExportInput = {
      view: reduceEvents(events)!,
      events,
      exportedAt: EXPORTED_AT,
      status: 'closed',
    };
    const entry = buildHtmlPayload(cut).entries.find((e) => e.kind === 'agent')!;
    expect(entry).toMatchObject({ streaming: false, cutShort: true, text: 'Half a ' });
    expect(renderMarkdownReport(cut)).toContain('_cut short when the session ended_');
    expect(renderMarkdownReport(cut)).not.toContain('still speaking');
  });

  it('cannot be broken out of by session text', async () => {
    const hostile = '</script><img src=x onerror=alert(1)> & \u2028 <!-- -->';
    const source = await runSession('problem', { prompt: hostile });
    const html = renderHtmlTranscript(source);
    expect(html).not.toContain('</script><img');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<!-- -->');
    expect(html).not.toContain('\u2028');
    // Exactly the two closing tags we wrote: the data block and the page script.
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    const data = embeddedData(html) as { session: { prompt: string } };
    expect(data.session.prompt).toBe(hostile.trim());
  });

  it('escapes the static <title>', () => {
    const view = cloneView(input('problem').view);
    (view.council as { name: string }).name = 'A </title><script>x</script>';
    const html = renderHtmlTranscript({ ...input('problem'), view });
    expect(html).toContain(
      '<title>A &lt;/title&gt;&lt;script&gt;x&lt;/script&gt;: Problem analysis</title>',
    );
  });
});

describe('Head of Council entries', () => {
  /** The debate session plus a Head directive and a floor action at the end. */
  function withHead(): ExportInput {
    const base = input('debate');
    const last = base.events.at(-1)!;
    const at = (n: number) => ({ seq: last.seq + n, sessionId: last.sessionId, ts: last.ts });
    const events: CouncilEvent[] = [
      ...base.events,
      {
        ...at(1),
        type: 'head:directed',
        payload: {
          messageId: 'msg-900',
          text: 'Security, what would make the review faster?',
          targetAgentIds: ['security'],
        },
      },
      {
        ...at(2),
        type: 'head:acted',
        payload: { action: 'pause', councilAgentId: null, note: 'Paused the session' },
      },
      { ...at(3), type: 'head:asked', payload: { messageId: 'msg-901', text: 'Summarise so far' } },
      {
        ...at(4),
        type: 'head:replied',
        payload: {
          messageId: 'msg-902',
          replyTo: 'msg-901',
          text: 'Security wants a faster review.',
          citations: ['msg-900'],
          kind: 'summary',
        },
      },
    ];
    return { ...base, events, view: reduceEvents(events)! };
  }

  it("render in Markdown with the Head's name", () => {
    const md = renderMarkdownReport(withHead());
    expect(md).toContain('**Head of Council** → Security & Risk');
    expect(md).toContain('Security, what would make the review faster?');
    expect(md).toContain('> _Head of Council:_ Paused the session');
  });

  it('include the private chat with the Head, with linked sources', () => {
    const md = renderMarkdownReport(withHead());
    expect(md).toContain('## Head of Council');
    expect(md).toContain('_Your private chat with Head of Council; members did not see it._');
    expect(md).toContain('**You**\n\nSummarise so far');
    expect(md).toContain('**Head of Council** · summary\n\nSecurity wants a faster review.');
    expect(md).toContain('_Sources: [msg-900](#msg-900)_');

    const data = buildHtmlPayload(withHead());
    expect(data.head).toEqual({
      name: 'Head of Council',
      chat: [
        { role: 'user', summary: false, text: 'Summarise so far', refs: [] },
        {
          role: 'head',
          summary: true,
          text: 'Security wants a faster review.',
          refs: [expect.objectContaining({ anchor: 'msg-900' })],
        },
      ],
    });
    expect(buildHtmlPayload(input('debate')).head).toBeNull();
    expect(renderMarkdownReport(input('debate'))).not.toContain('## Head of Council');
  });

  it('render in the HTML payload, with an anchor for the directive', () => {
    const data = buildHtmlPayload(withHead());
    const directive = data.entries.find((e) => e.kind === 'head_directive')!;
    expect(directive).toMatchObject({
      anchor: 'msg-900',
      title: 'Head of Council → Security & Risk',
      involves: ['security'],
    });
    const action = data.entries.find((e) => e.kind === 'head_action')!;
    expect(action).toMatchObject({ title: 'Head of Council', text: 'Paused the session' });
  });
});

describe('determinism', () => {
  it.each(MODES)('renders identical output for the same %s input', async (mode) => {
    const again = await runSession(mode, { spotlight: mode === 'debate' });
    const first = input(mode);
    for (const render of [renderJsonExport, renderMarkdownReport, renderHtmlTranscript]) {
      expect(render(again)).toBe(render(first));
      expect(render(first)).toBe(render(first));
    }
  });
});

describe('sources', () => {
  const reader: LinkReader = {
    read: (url) =>
      Promise.resolve(
        url.endsWith('/gone')
          ? { status: 'failed', error: 'The page was not found (404)' }
          : { status: 'read', title: 'Checkout | study', text: 'Conversion fell 8%.' },
      ),
  };
  let input: ExportInput;
  beforeAll(async () => {
    input = await runSession('problem', {
      prompt: `${PROMPT} https://example.com/study https://example.com/gone`,
      linkReader: reader,
    });
  });

  it('list every page in Markdown, with page citations linking to them', () => {
    const md = renderMarkdownReport(input);
    expect(md).toContain('## Sources');
    expect(md).toContain(
      '- <a id="src-1"></a>`src-1` [Checkout | study](<https://example.com/study>) (a link you sent)',
    );
    expect(md).toContain(
      '`src-2` [example.com](<https://example.com/gone>) (a link you sent) — not read: The page was not found (404)',
    );
    expect(md).not.toContain('https example com');
    expect(md).toContain('_Pages: [src-1](#src-1)_');
  });

  it('carry pages and citations in the HTML payload', () => {
    const payload = buildHtmlPayload(input);
    expect(payload.sources).toEqual([
      {
        id: 'src-1',
        anchor: 'src-1',
        title: 'Checkout | study',
        url: 'https://example.com/study',
        origin: 'A link you sent',
        error: null,
      },
      {
        id: 'src-2',
        anchor: 'src-2',
        title: 'example.com',
        url: 'https://example.com/gone',
        origin: 'A link you sent',
        error: 'The page was not found (404)',
      },
    ]);
    const cited = payload.entries.filter((e) => e.pages.length > 0);
    expect(cited.length).toBeGreaterThan(0);
    expect(cited[0]!.pages).toEqual([{ messageId: 'src-1', anchor: 'src-1' }]);
    expect(renderHtmlTranscript(input)).toContain('<section id="sources"');
  });

  it('round-trip through the JSON archive', () => {
    const archive = parseSessionArchive(renderJsonExport(input));
    expect(reduceEvents(archive.events)?.sources).toHaveLength(2);
  });
});
