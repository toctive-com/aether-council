import type { CouncilEvent } from '@aether/shared';
import { useEffect, useMemo, useState } from 'react';
import { ReplayCursor, buildTimeline, countAt, nextBeat, prevBeat } from './replay';

export const REPLAY_SPEEDS = [0.5, 1, 2, 4, 8, 16] as const;

/**
 * Plays an event log back in (capped) real time. `position` is replay time in ms; the
 * view is the reducer's state after every event at or before it, exactly as it was live.
 */
export function useReplay(events: readonly CouncilEvent[], initialSpeed = 1) {
  const timeline = useMemo(() => buildTimeline(events), [events]);
  // Follows the log: a revalidated loader can hand over a longer log for the same session.
  const cursor = useMemo(() => new ReplayCursor(events), [events]);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(initialSpeed);

  const count = Math.max(1, countAt(timeline, position));
  const view = cursor.viewAt(count);
  const finished = count >= events.length;

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const dt = now - last;
      last = now;
      setPosition((p) => Math.min(timeline.total, p + dt * speed));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, timeline.total]);

  // Stop at the end rather than spinning.
  if (playing && finished) setPlaying(false);

  const seekToCount = (n: number) => setPosition(timeline.at[Math.max(0, n - 1)] ?? 0);

  return {
    view,
    count,
    total: events.length,
    position,
    duration: timeline.total,
    playing,
    speed,
    finished,
    play: () => {
      if (finished) setPosition(0);
      setPlaying(true);
    },
    pause: () => setPlaying(false),
    setSpeed,
    seek: (ms: number) => setPosition(Math.max(0, Math.min(timeline.total, ms))),
    stepForward: () => {
      setPlaying(false);
      seekToCount(nextBeat(events, count));
    },
    stepBack: () => {
      setPlaying(false);
      seekToCount(prevBeat(events, count));
    },
    toEnd: () => {
      setPlaying(false);
      setPosition(timeline.total);
    },
    restart: () => setPosition(0),
  };
}

export type ReplayControls = ReturnType<typeof useReplay>;
