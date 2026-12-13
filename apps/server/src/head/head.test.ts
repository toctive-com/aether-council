import {
  findPresetCouncil,
  reduceEvents,
  type CouncilEvent,
  type EventOfType,
} from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { MockCouncilEngine } from '../mock/mock-engine.js';
import { createInstantClock } from '../orchestrator/clock.js';
import { COMMAND_RULES, CouncilSession } from '../orchestrator/council-session.js';
import { headSummary, readMessages, resolveMember, sessionDigest } from './digest.js';
import { normalizeHeadCommand, phraseQuestion } from './rule-head.js';
import type { LinkReader } from '../web/link-reader.js';

const council = findPresetCouncil('strategy-council')!;
const PROMPT = 'Should we rebuild our checkout as microservices before Black Friday?';

const reader: LinkReader = {
  read: (url) =>
    Promise.resolve(
      url.endsWith('/gone')
        ? { status: 'failed', error: 'The page was not found (404)' }
        : {
            status: 'read',
            title: 'Checkout study',
            text: 'Conversion fell 8% after the redesign.',
          },
    ),
};

function createSession(
  options: { paused?: boolean; head?: { name?: string }; links?: boolean } = {},
) {
  return new CouncilSession({
    ...(options.links ? { linkReader: reader } : {}),
    council: options.head ? { ...council, head: options.head } : council,
    mode: 'debate',
    prompt: PROMPT,
    engine: new MockCouncilEngine({ slipRate: 0 }),
    sessionId: 'sess-head',
    seed: 42,
    clock: createInstantClock(),
    timing: { tokenDelayMs: 0, subAgentDelayMs: 0, turnGapMs: 0 },
    ...(options.paused ? { pacing: { paused: true } } : {}),
  });
}

async function afterRound(options: Parameters<typeof createSession>[0] = {}) {
  const session = createSession(options);
  await session.start();
  return session;
}

const ofType = <T extends CouncilEvent['type']>(events: readonly CouncilEvent[], type: T) =>
  events.filter((e): e is EventOfType<T> => e.type === type);

const lastReply = (session: CouncilSession) => {
  const reply = session.view.head.chat.at(-1);
  if (reply?.role !== 'head') throw new Error('No Head reply');
  return reply;
};

async function ask(session: CouncilSession, text: string) {
  await session.askHead(text);
  return lastReply(session);
}

describe('digest', () => {
  it('describes the session with message ids to cite', async () => {
    const session = await afterRound();
    const digest = sessionDigest(session.index, session.view, 'Head of Council');
    expect(digest).toContain(`Question: ${PROMPT}`);
    expect(digest).toContain('The floor is open: the opening round is over.');
    expect(digest).toMatch(/- security: Security & Risk, /);
    expect(digest).toMatch(/\[msg-\d+\] Security & Risk \(position\): /);
    expect(digest).toMatch(/challenged .+ on msg-\d+/);
  });

  it('keeps the newest transcript lines within the budget', async () => {
    const session = await afterRound();
    const digest = sessionDigest(session.index, session.view, 'Head', 300);
    expect(digest).toMatch(/earlier line\(s\) omitted; read them with read_messages/);
  });

  it('reads one member, or messages by id, and rejects unknown members', async () => {
    const session = await afterRound();
    const byMember = readMessages(session.index, session.view, 'Head', { agentId: 'security' });
    expect(byMember.ok).toBe(true);
    if (byMember.ok) {
      expect(byMember.citations.length).toBeGreaterThan(0);
      expect(byMember.observation.split('\n').every((l) => l.includes('Security & Risk'))).toBe(
        true,
      );
      const byId = readMessages(session.index, session.view, 'Head', {
        messageIds: [byMember.citations[0]!],
      });
      expect(byId).toMatchObject({ ok: true, citations: [byMember.citations[0]] });
    }
    expect(readMessages(session.index, session.view, 'Head', { agentId: 'legal' }).ok).toBe(false);
    expect(readMessages(session.index, session.view, 'Head', {}).ok).toBe(false);
  });

  it('summarises with citations to real messages only', async () => {
    const session = await afterRound();
    const { text, citations } = headSummary(session.index, session.view);
    expect(text).toMatch(/^Where each member stands:/);
    expect(text).toContain('Points of contention:');
    expect(citations.length).toBeGreaterThan(0);
    for (const id of citations) expect(session.view.messageIndex).toHaveProperty(id);
  });

  it('resolves members by id, name, role or first word', () => {
    const index = createSession().index;
    expect(resolveMember(index, 'security')).toBe('security');
    expect(resolveMember(index, 'Security & Risk')).toBe('security');
    expect(resolveMember(index, '@Architecture')).toBe('architecture');
    expect(resolveMember(index, 'legal')).toBeNull();
  });
});

describe('demo Head commands', () => {
  it('normalises commands and phrases questions for members', () => {
    expect(normalizeHeadCommand('  Please  Summarise so far!! ')).toBe('Summarise so far');
    expect(phraseQuestion('about', 'the Q3 launch')).toBe('What is your view on the Q3 launch?');
    expect(phraseQuestion('whether', 'we can ship')).toBe('Do you think we can ship?');
    expect(phraseQuestion('to', 'check the budget')).toBe('Please check the budget.');
    expect(phraseQuestion(undefined, 'is it safe?')).toBe('Is it safe?');
  });

  it('answers in the private chat and keeps it out of the transcript', async () => {
    const session = await afterRound();
    const before = session.view.transcript.length;
    const reply = await ask(session, 'Summarise so far');
    expect(reply.kind).toBe('summary');
    expect(reply.citations.length).toBeGreaterThan(0);
    expect(session.view.transcript).toHaveLength(before);
    expect(session.view.head.latestSummary?.messageId).toBe(reply.messageId);
    expect(session.view.head.working).toBe(false);
    const types = session
      .events()
      .slice(-4)
      .map((e) => e.type);
    expect(types).toEqual(['head:asked', 'head:working', 'head:replied', 'head:working']);
  });

  it('answers mid-round from what has happened so far', async () => {
    const session = createSession({ paused: true });
    const round = session.start();
    expect(COMMAND_RULES.askHead).toContain('running');
    const reply = await ask(session, 'where are we?');
    expect(reply.text).toMatch(/Nothing has been said yet/);
    // Asking members has to wait for the floor.
    const asked = await ask(session, 'ask security about the launch date');
    expect(asked.text).toMatch(/opening round is still running/);
    session.setPacing({ paused: false });
    await round;
  });

  it('puts a question to a member, who answers in the transcript in reply to it', async () => {
    const session = await afterRound();
    const reply = await ask(session, 'Ask Security about the launch date');
    const directive = ofType(session.events(), 'head:directed').at(-1)!;
    expect(directive.payload).toMatchObject({
      text: 'What is your view on the launch date?',
      targetAgentIds: ['security'],
    });
    const answer = ofType(session.events(), 'agent:speaking_start').at(-1)!;
    expect(answer.payload).toMatchObject({
      councilAgentId: 'security',
      turnKind: 'invited',
      inReplyToMessageId: directive.payload.messageId,
    });
    expect(reply.text).toMatch(/^I asked Security & Risk\. \[msg-\d+\] Security & Risk/);
    expect(reply.citations).toEqual([answer.payload.messageId]);
    expect(session.status).toBe('awaiting_user');
    const exchanges = ofType(session.events(), 'session:exchange').slice(-2);
    expect(exchanges.map((e) => e.payload.state)).toEqual(['started', 'settled']);
  });

  it('asks the whole council', async () => {
    const session = await afterRound();
    await ask(session, 'ask everyone whether we can launch in Q3');
    const directive = ofType(session.events(), 'head:directed').at(-1)!;
    expect(directive.payload.targetAgentIds).toEqual(session.index.agentIds);
    const starts = ofType(session.events(), 'agent:speaking_start').filter(
      (e) => e.payload.inReplyToMessageId === directive.payload.messageId,
    );
    expect(starts.map((e) => e.payload.councilAgentId)).toEqual(session.index.agentIds);
  });

  it('runs the floor: 1-on-1, end it, pause and resume, all recorded', async () => {
    const session = await afterRound();
    await ask(session, '1-on-1 with architecture');
    expect(session.view.spotlightAgentId).toBe('architecture');
    expect(lastReply(session).text).toMatch(/Started a 1-on-1 with Architecture & Systems/);
    await ask(session, 'end the 1-on-1');
    expect(session.view.spotlightAgentId).toBeNull();
    await ask(session, 'pause');
    expect(session.pacing.paused).toBe(true);
    await ask(session, 'resume');
    expect(session.pacing.paused).toBe(false);
    expect(ofType(session.events(), 'head:acted').map((e) => e.payload.action)).toEqual([
      'spotlight',
      'end_spotlight',
      'pause',
      'resume',
    ]);
    const notes = session.view.transcript.flatMap((e) =>
      e.kind === 'head_action' ? [e.note] : [],
    );
    expect(notes).toEqual([
      'Started a 1-on-1 with Architecture & Systems',
      'Ended the 1-on-1 with Architecture & Systems',
      'Paused the session',
      'Resumed the session',
    ]);
  });

  it('invites and dismisses raised hands', async () => {
    const session = await afterRound();
    session.spotlight('security');
    await session.sendUserMessage(
      'Should we add a review gate and MFA on admin login before the launch date?',
    );
    const raised = session.index.agentIds.filter((id) => session.view.agents[id]?.pendingPing);
    expect(raised.length).toBeGreaterThan(0);
    const [first, second] = raised;
    const invited = await ask(session, `invite ${first}`);
    expect(invited.citations).toHaveLength(1);
    expect(session.view.agents[first!]?.pendingPing).toBeNull();
    if (second) {
      await ask(session, `dismiss ${second}`);
      expect(session.view.agents[second]?.pendingPing).toBeNull();
    }
    const again = await ask(session, `invite ${first}`);
    expect(again.text).toMatch(/has not raised a hand/);
  });

  it('answers what a member said and who disagrees', async () => {
    const session = await afterRound();
    const said = await ask(session, 'What did Product say?');
    expect(said.text).toMatch(/Product & Scope/);
    expect(said.citations.length).toBeGreaterThan(0);
    const contention = await ask(session, 'who disagrees?');
    expect(contention.text).toMatch(/^Open points of contention:\n- .+ challenged /);
  });

  it('explains itself for unknown members and requests', async () => {
    const session = await afterRound();
    expect((await ask(session, 'ask Legal about contracts')).text).toMatch(
      /There is no member called “Legal”/,
    );
    expect((await ask(session, 'sing a song')).text).toMatch(/^I didn't understand that\./);
    // Pacing words inside a longer request are not pacing commands.
    await ask(session, 'wait, what did Product say?');
    await ask(session, 'continue the summary');
    expect(session.pacing.paused).toBe(false);
    expect(session.events().some((e) => e.type === 'head:acted')).toBe(false);
    expect((await ask(session, 'help')).text).toMatch(/ask X about P/);
  });

  it("takes one question at a time and uses the council's name for it", async () => {
    const session = await afterRound({ head: { name: 'Chief of Staff' } });
    const first = session.askHead('ask everyone about risks');
    expect(() => session.askHead('summarise')).toThrow(
      expect.objectContaining({ code: 'HEAD_BUSY' }),
    );
    expect(() => session.askHead('summarise')).toThrow(/^Chief of Staff is still working/);
    await first;
    expect(() => session.askHead('  ')).toThrow(expect.objectContaining({ code: 'EMPTY_MESSAGE' }));
    const directive = session.view.transcript.find((e) => e.kind === 'head_directive');
    expect(directive).toBeDefined();
  });

  it('stops cleanly when the session closes mid-turn', async () => {
    const session = await afterRound();
    const turn = session.askHead('ask everyone about the budget');
    await session.close();
    await turn;
    expect(session.view.closed).toBe('completed');
    expect(session.view.head.working).toBe(false);
    expect(() => session.askHead('summarise')).toThrow(/while the session is closed/);
  });

  it('leaves a log that rebuilds the same view', async () => {
    const session = await afterRound();
    await ask(session, 'ask security about the launch date');
    await ask(session, 'summarise');
    expect(reduceEvents(session.events())).toEqual(session.view);
    expect(session.view.anomalies).toEqual([]);
  });
});

describe('sources', () => {
  it('reads a link in a question, cites it and lists it in the digest', async () => {
    const session = await afterRound({ links: true });
    const reply = await ask(session, 'What does https://example.com/study tell us?');
    expect(reply.text).toContain('I read the page');
    expect(reply.text).toContain('[src-1] Checkout study — https://example.com/study');
    expect(reply.citations).toEqual(['src-1']);
    const digest = sessionDigest(session.index, session.view, 'Head of Council');
    expect(digest).toContain('Sources (pages read');
    expect(digest).toContain('[src-1] Checkout study');
    const read = readMessages(session.index, session.view, 'Head of Council', {
      messageIds: ['src-1'],
    });
    expect(read).toMatchObject({ ok: true, citations: ['src-1'] });
  });

  it('lists the pages read, failed ones included, and says when there are none', async () => {
    const none = await afterRound({ links: true });
    expect((await ask(none, 'what do the links say?')).text).toMatch(/No pages have been read/);
    const session = await afterRound({ links: true });
    await session.sendUserMessage('See https://example.com/study and https://example.com/gone');
    const reply = await ask(session, 'What does the page say?');
    expect(reply.text).toContain('Pages read in this session:');
    expect(reply.text).toContain('could not be read (The page was not found (404))');
    expect(reply.citations).toEqual(['src-1']);
  });

  it('still asks members when the request carries a link', async () => {
    const session = await afterRound({ links: true });
    const reply = await ask(session, 'ask security about https://example.com/study');
    expect(reply.text).toMatch(/^I asked Security & Risk\./);
  });

  it('explains that guests cannot have links read', async () => {
    const session = await afterRound();
    expect((await ask(session, 'Read https://example.com/study')).text).toMatch(/sign in/);
  });
});
