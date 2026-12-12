import { applyEvent, type CouncilEvent, type SessionView } from '@aether/shared';

/** Longest pause kept between two events; longer silences (a user thinking) are shortened. */
export const MAX_GAP_MS = 1500;
/** Shortest step between events, so events stamped in the same millisecond still play in order
 *  one at a time (and the replay can start on `session:started` alone). */
export const MIN_GAP_MS = 1;
const CHECKPOINT_EVERY = 200;

/**
 * Replay time for each event at 1x: the real gaps between event timestamps, each clamped to
 * `MIN_GAP_MS..maxGapMs`. `at[i]` is when event `i` plays; `total` is when the last one does.
 */
export interface Timeline {
  at: number[];
  total: number;
}

export function buildTimeline(events: readonly CouncilEvent[], maxGapMs = MAX_GAP_MS): Timeline {
  const at: number[] = [];
  let t = 0;
  events.forEach((e, i) => {
    if (i > 0) {
      const gap = Date.parse(e.ts) - Date.parse(events[i - 1]!.ts);
      t += Math.min(Math.max(Number.isFinite(gap) ? gap : 0, MIN_GAP_MS), maxGapMs);
    }
    at.push(t);
  });
  return { at, total: t };
}

/** How many events have played by `position` (ms of replay time). */
export function countAt(timeline: Timeline, position: number): number {
  const { at } = timeline;
  let lo = 0;
  let hi = at.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at[mid]! <= position) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Tokens are the bulk of a log; stepping skips them so one step is one visible beat. */
const isBeat = (e: CouncilEvent) => e.type !== 'agent:token';

/** Event count after the next beat (the first event always plays: it starts the session). */
export function nextBeat(events: readonly CouncilEvent[], count: number): number {
  for (let i = Math.max(count, 1); i < events.length; i += 1) if (isBeat(events[i]!)) return i + 1;
  return events.length;
}

/** Event count just after the previous beat, never below 1. */
export function prevBeat(events: readonly CouncilEvent[], count: number): number {
  for (let i = count - 2; i >= 1; i -= 1) if (isBeat(events[i]!)) return i + 1;
  return Math.min(1, events.length);
}

/**
 * Session views at any point of a log. Moving forward applies only the new events; moving
 * back restarts from the nearest checkpoint, so scrubbing stays cheap on long sessions.
 */
export class ReplayCursor {
  private readonly checkpoints = new Map<number, SessionView>();
  private count = 0;
  private view: SessionView | null = null;

  constructor(private readonly events: readonly CouncilEvent[]) {}

  viewAt(target: number): SessionView | null {
    const goal = Math.max(0, Math.min(target, this.events.length));
    if (goal < this.count) {
      const base = Math.floor(goal / CHECKPOINT_EVERY) * CHECKPOINT_EVERY;
      this.count = base;
      this.view = base === 0 ? null : this.checkpoints.get(base)!;
    }
    while (this.count < goal) {
      this.view = applyEvent(this.view, this.events[this.count]!);
      this.count += 1;
      if (this.count % CHECKPOINT_EVERY === 0) this.checkpoints.set(this.count, this.view);
    }
    return this.view;
  }
}

/** "83500" → "1:23". */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Phase changes on the timeline, for scrubber markers. */
export function phaseMarks(events: readonly CouncilEvent[], timeline: Timeline) {
  return events.flatMap((e, i) =>
    e.type === 'session:phase' ? [{ at: timeline.at[i]!, phase: e.payload.phase }] : [],
  );
}
