import type { SessionPhase } from '@aether/shared';
import { useId } from 'react';
import { PHASE_LABEL } from '../labels';
import { formatClock } from './replay';
import { REPLAY_SPEEDS, type ReplayControls } from './use-replay';

export interface ReplayBarProps {
  replay: ReplayControls;
  marks: readonly { at: number; phase: SessionPhase }[];
}

const BTN =
  'rounded-md border border-line px-2.5 py-1 text-xs text-muted hover:border-line-strong hover:text-ink disabled:opacity-40';

/** Transport for a replay: play/pause, beat steps, a scrubber with phase marks, and speed. */
export function ReplayBar({ replay, marks }: ReplayBarProps) {
  const id = useId();
  const pct = (ms: number) => (replay.duration === 0 ? 0 : (ms / replay.duration) * 100);
  return (
    <section
      aria-label="Replay controls"
      data-testid="replay-bar"
      data-count={replay.count}
      data-total={replay.total}
      data-playing={replay.playing}
      className="panel flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2"
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className={BTN}
          onClick={replay.restart}
          aria-label="Back to the start"
        >
          ⏮
        </button>
        <button type="button" className={BTN} onClick={replay.stepBack} aria-label="Previous beat">
          ◀ Beat
        </button>
        <button
          type="button"
          onClick={replay.playing ? replay.pause : replay.play}
          className="min-w-20 rounded-md bg-accent-strong px-3 py-1 text-xs font-semibold text-hall"
        >
          {replay.playing ? 'Pause' : replay.finished ? 'Replay' : 'Play'}
        </button>
        <button
          type="button"
          className={BTN}
          onClick={replay.stepForward}
          disabled={replay.finished}
          aria-label="Next beat"
        >
          Beat ▶
        </button>
        <button
          type="button"
          className={BTN}
          onClick={replay.toEnd}
          disabled={replay.finished}
          aria-label="Jump to the end"
        >
          ⏭
        </button>
      </div>

      <div className="relative flex min-w-48 flex-1 items-center">
        <label htmlFor={`${id}-scrub`} className="sr-only">
          Replay position
        </label>
        <input
          id={`${id}-scrub`}
          type="range"
          min={0}
          max={Math.max(1, Math.round(replay.duration))}
          step={1}
          value={Math.round(replay.position)}
          onChange={(e) => replay.seek(Number(e.target.value))}
          aria-valuetext={`${formatClock(replay.position)} of ${formatClock(replay.duration)}`}
          className="w-full accent-[var(--color-accent-strong)]"
        />
        {marks.map((m) => (
          <span
            key={`${m.phase}:${m.at}`}
            aria-hidden
            title={PHASE_LABEL[m.phase]}
            className="pointer-events-none absolute top-full mt-0.5 h-1.5 w-px bg-line-strong"
            style={{ left: `${pct(m.at)}%` }}
          />
        ))}
      </div>
      <span className="text-xs text-muted tabular-nums" data-testid="replay-clock">
        {formatClock(replay.position)} / {formatClock(replay.duration)}
      </span>

      <div role="group" aria-label="Replay speed" className="flex items-center gap-0.5">
        {REPLAY_SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={replay.speed === s}
            onClick={() => replay.setSpeed(s)}
            className={`rounded-md px-1.5 py-1 text-xs tabular-nums ${
              replay.speed === s ? 'bg-accent-soft text-ink' : 'text-muted hover:text-ink'
            }`}
          >
            {s}x
          </button>
        ))}
      </div>
      <span className="w-full text-[11px] text-faint tabular-nums sm:w-auto">
        Event {replay.count} of {replay.total}
      </span>
    </section>
  );
}
