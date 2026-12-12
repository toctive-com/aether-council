import { reduceEvents, type CouncilEvent } from '@aether/shared';
import { describe, expect, it } from 'vitest';
import {
  ReplayCursor,
  buildTimeline,
  countAt,
  formatClock,
  nextBeat,
  phaseMarks,
  prevBeat,
} from './replay';
import { createEventFactory } from '@aether/shared/testing';
import { sampleLog, started } from './replay.fixtures';

/** Same events, re-stamped `gaps[i]` ms after the previous one. */
function stamp(events: CouncilEvent[], gaps: number[]): CouncilEvent[] {
  let t = Date.parse('2026-01-01T00:00:00Z');
  return events.map((e, i) => {
    t += i === 0 ? 0 : gaps[i - 1]!;
    return { ...e, ts: new Date(t).toISOString() };
  });
}

describe('buildTimeline / countAt', () => {
  it('keeps real gaps but caps long silences', () => {
    const events = stamp(sampleLog().slice(0, 4), [100, 60_000, 40]);
    const timeline = buildTimeline(events, 1500);
    expect(timeline.at).toEqual([0, 100, 1600, 1640]);
    expect(timeline.total).toBe(1640);
    expect(countAt(timeline, -1)).toBe(0);
    expect(countAt(timeline, 0)).toBe(1);
    expect(countAt(timeline, 1599)).toBe(2);
    expect(countAt(timeline, 5000)).toBe(4);
  });

  it('ignores clock skew and spaces same-millisecond events apart', () => {
    const events = stamp(sampleLog().slice(0, 4), [-500, 10, 0]);
    expect(buildTimeline(events).at).toEqual([0, 1, 11, 12]);
    expect(countAt(buildTimeline(events), 0)).toBe(1);
  });
});

describe('beats', () => {
  const events = sampleLog();
  it('steps over tokens one visible beat at a time', () => {
    expect(nextBeat(events, 0)).toBe(2); // started + first phase
    expect(nextBeat(events, 2)).toBe(3); // speaking_start
    expect(nextBeat(events, 3)).toBe(7); // tokens, then speaking_end
    expect(nextBeat(events, events.length)).toBe(events.length);
    expect(prevBeat(events, 7)).toBe(3);
    expect(prevBeat(events, 2)).toBe(1);
  });
});

describe('ReplayCursor', () => {
  it('matches a full reduction at every point, forwards and backwards', () => {
    const events = sampleLog();
    const cursor = new ReplayCursor(events);
    for (const n of [events.length, 3, 0, 5, 1, events.length]) {
      expect(cursor.viewAt(n)).toEqual(reduceEvents(events.slice(0, n)));
    }
  });

  it('rebuilds from checkpoints on long logs', () => {
    const f = createEventFactory();
    const events: CouncilEvent[] = [started(f)];
    events.push(
      f.emit('agent:speaking_start', {
        councilAgentId: 'security',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
    );
    for (let i = 0; i < 650; i += 1)
      events.push(
        f.emit('agent:token', { councilAgentId: 'security', messageId: 'm1', delta: 'x' }),
      );
    const cursor = new ReplayCursor(events);
    cursor.viewAt(events.length);
    for (const n of [450, 199, 401, 652]) {
      expect(cursor.viewAt(n)).toEqual(reduceEvents(events.slice(0, n)));
    }
  });
});

describe('helpers', () => {
  it('formats replay time and marks phases', () => {
    expect(formatClock(83_500)).toBe('1:24');
    expect(formatClock(0)).toBe('0:00');
    const events = stamp(sampleLog(), [10, 10, 10, 10, 10, 10, 10]);
    expect(phaseMarks(events, buildTimeline(events))).toEqual([
      { at: 10, phase: 'round' },
      { at: 70, phase: 'awaiting_user' },
    ]);
  });
});
