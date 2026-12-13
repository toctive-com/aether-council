import {
  buildAgentMessagePayload,
  findPresetCouncil,
  indexCouncil,
  reduceEvents,
} from '@aether/shared';
import { createEventFactory } from '@aether/shared/testing';
import { describe, expect, it } from 'vitest';
import { awarenessLines, findingsFor } from '../agents/awareness.js';
import { mapWithConcurrency } from './concurrency.js';
import { speechChunks } from './speech.js';
import { buildSummary } from './summary-builder.js';

const council = findPresetCouncil('strategy-council')!;
const index = indexCouncil(council);

function scriptedView() {
  const f = createEventFactory();
  const turn = (
    agentId: string,
    messageId: string,
    turnKind: 'position' | 'challenge' | 'defense',
    text: string,
    tag: string,
    inReplyToMessageId?: string,
  ) => [
    f.emit('agent:speaking_start', {
      councilAgentId: agentId,
      messageId,
      turnKind,
      isSpotlightDiscussion: false,
      ...(inReplyToMessageId ? { inReplyToMessageId } : {}),
    }),
    f.emit(
      'agent:message',
      buildAgentMessagePayload(agentId, messageId, [
        { text, scopeTag: tag, citationsToSubAgents: [] },
      ]),
    ),
    f.emit('agent:speaking_end', { councilAgentId: agentId, messageId }),
  ];
  return reduceEvents([
    f.emit('session:started', {
      mode: 'debate',
      prompt: 'p',
      council,
      seed: 1,
      provider: { kind: 'mock' },
    }),
    f.emit('subagent:working', {
      councilAgentId: 'security',
      subAgentId: 'threat-modeler',
      taskSummary: 't',
    }),
    f.emit('subagent:completed', {
      councilAgentId: 'security',
      subAgentId: 'threat-modeler',
      findingSummary: 'Signup is abusable.',
      severity: 'notable',
    }),
    ...turn('security', 'm1', 'position', 'Add a review gate.', 'sec.controls'),
    f.emit('agent:deferral', {
      councilAgentId: 'security',
      messageId: 'm1',
      topic: 'Rollout dates',
      toAgentId: 'execution',
    }),
    f.emit('crossexam:challenge', {
      challengerId: 'execution',
      targetAgentId: 'security',
      targetMessageId: 'm1',
      intersectingTag: 'sec.controls',
    }),
    ...turn('execution', 'm2', 'challenge', 'That moves the launch date.', 'exec.milestones', 'm1'),
    ...turn('security', 'm3', 'defense', 'The gate stays.', 'sec.controls', 'm2'),
    f.emit('user:message', { messageId: 'u1', text: 'Thanks', targetAgentId: null, mentions: [] }),
  ])!;
}

describe('buildSummary', () => {
  it('restates and cites transcript content only', () => {
    const summary = buildSummary(index, scriptedView());
    expect(summary.sections).toEqual([
      {
        ownerAgentId: 'execution',
        points: [{ text: 'That moves the launch date.', messageIds: ['m2'] }],
      },
      {
        ownerAgentId: 'security',
        points: [
          { text: 'Add a review gate.', messageIds: ['m1'] },
          { text: 'The gate stays.', messageIds: ['m3'] },
        ],
      },
    ]);
    expect(summary.chair).toEqual([
      { text: 'Security & Risk: Add a review gate.', messageIds: ['m1'] },
      {
        text: 'Execution & Delivery challenged Security & Risk on Security controls; Security & Risk answered and held the position.',
        messageIds: ['m1', 'm2', 'm3'],
      },
      { text: '1 turn deferred topics to Execution & Delivery.', messageIds: ['m1'] },
    ]);
  });
});

describe('awareness', () => {
  it('lists what every agent heard, including deferrals and the user', () => {
    expect(awarenessLines(index, scriptedView())).toEqual([
      { speaker: 'Security & Risk', text: 'Add a review gate.' },
      {
        speaker: 'Security & Risk',
        text: 'Outside my scope — deferring to Execution & Delivery. (Rollout dates)',
      },
      { speaker: 'Execution & Delivery', text: 'That moves the launch date.' },
      { speaker: 'Security & Risk', text: 'The gate stays.' },
      { speaker: 'User', text: 'Thanks' },
    ]);
  });

  it('includes the Head of Council addressing members, never its private chat', () => {
    const f = createEventFactory();
    const view = reduceEvents([
      f.emit('session:started', {
        mode: 'debate',
        prompt: 'p',
        council: { ...council, head: { name: 'Chief of Staff' } },
        seed: 1,
        provider: { kind: 'mock' },
      }),
      f.emit('head:asked', { messageId: 'h1', text: 'Private question' }),
      f.emit('head:replied', {
        messageId: 'h2',
        replyTo: 'h1',
        text: 'Private answer',
        citations: [],
        kind: 'answer',
      }),
      f.emit('head:directed', {
        messageId: 'h3',
        text: 'Security, what would make the gate faster?',
        targetAgentIds: ['security'],
      }),
      f.emit('head:acted', { action: 'pause', councilAgentId: null, note: 'Paused' }),
    ])!;
    expect(awarenessLines(index, view)).toEqual([
      { speaker: 'Chief of Staff', text: 'Security, what would make the gate faster?' },
    ]);
  });

  it('keeps the newest lines within the budget and marks the omission', () => {
    const lines = awarenessLines(index, scriptedView(), 60);
    expect(lines[0]).toEqual({ speaker: 'System', text: '3 earlier line(s) omitted.' });
    expect(lines.slice(1).map((l) => l.text)).toEqual(['The gate stays.', 'Thanks']);
  });

  it('returns completed findings, excluding failed sub-agents', () => {
    const view = scriptedView();
    expect(findingsFor(view, 'security')).toEqual([
      { subAgentId: 'threat-modeler', findingSummary: 'Signup is abusable.', severity: 'notable' },
    ]);
    expect(findingsFor(view, 'security', new Set(['threat-modeler']))).toEqual([]);
    expect(findingsFor(view, 'legal')).toEqual([]);
  });
});

describe('mapWithConcurrency', () => {
  it('keeps input order and never exceeds the limit', async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await mapWithConcurrency([5, 1, 3, 2, 4], 2, async (n) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, n));
      inFlight -= 1;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 30, 20, 40]);
    expect(peak).toBe(2);
    await expect(mapWithConcurrency([1], 0, () => Promise.resolve(1))).rejects.toThrow(RangeError);
  });
});

describe('speechChunks', () => {
  it('splits into words that concatenate back to the text', () => {
    const text = 'On latency,  rebuild checkout\nneeds attention. ';
    const chunks = speechChunks(text);
    expect(chunks.join('')).toBe(text);
    expect(chunks[0]).toBe('On ');
    expect(speechChunks('')).toEqual([]);
  });
});
