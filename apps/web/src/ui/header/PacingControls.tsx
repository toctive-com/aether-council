const SPEEDS = [1, 1.5, 2] as const;

export interface PacingControlsProps {
  speed: number;
  paused: boolean;
  /** False once the session can no longer change (closed, ended, read-only). */
  enabled: boolean;
  onChange: (change: { speed?: number; paused?: boolean; step?: true }) => void;
}

const btn =
  'inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-xs font-medium tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-40';

/** Live simulation speed: 1x / 1.5x / 2x, Pause / Resume and Step (advance one beat while paused). */
export function PacingControls({ speed, paused, enabled, onChange }: PacingControlsProps) {
  return (
    <div
      role="group"
      aria-label="Simulation speed"
      className="inline-flex items-center gap-0.5 rounded-lg border border-line bg-panel-solid/70 p-0.5"
    >
      {SPEEDS.map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={speed === s}
          disabled={!enabled}
          onClick={() => onChange({ speed: s })}
          className={`${btn} ${speed === s ? 'bg-accent-soft text-ink' : 'text-muted hover:text-ink'}`}
        >
          {s}x
        </button>
      ))}
      <span aria-hidden className="mx-0.5 h-5 w-px bg-line" />
      <button
        type="button"
        aria-pressed={paused}
        disabled={!enabled}
        onClick={() => onChange({ paused: !paused })}
        className={`${btn} ${paused ? 'bg-status-flagged/20 text-status-flagged' : 'text-muted hover:text-ink'}`}
      >
        {paused ? 'Resume' : 'Pause'}
      </button>
      <button
        type="button"
        disabled={!enabled || !paused}
        title={paused ? 'Advance one step' : 'Pause first to step through the session'}
        onClick={() => onChange({ step: true })}
        className={`${btn} text-muted hover:text-ink`}
      >
        Step
      </button>
    </div>
  );
}
