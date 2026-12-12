import { SESSION_MODES, type SessionMode } from '@aether/shared';
import { useRef, type KeyboardEvent } from 'react';
import { MODE_HINT, MODE_LABEL } from '../labels';

export interface ModeSwitcherProps {
  value: SessionMode;
  onChange: (mode: SessionMode) => void;
  /** Read-only while a session runs: a session's mode is fixed when it starts. */
  disabled?: boolean;
}

/** Problem Analysis | Open Debate | Goal & Execution Plan, as an accessible radio group. */
export function ModeSwitcher({ value, onChange, disabled = false }: ModeSwitcherProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const delta =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    if (delta === 0 || disabled) return;
    event.preventDefault();
    const next = (index + delta + SESSION_MODES.length) % SESSION_MODES.length;
    onChange(SESSION_MODES[next]!);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label="Council mode"
      className="inline-flex rounded-full border border-line bg-panel-solid/70 p-0.5"
    >
      {SESSION_MODES.map((mode, index) => {
        const checked = mode === value;
        return (
          <button
            key={mode}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={disabled && !checked}
            title={MODE_HINT[mode]}
            onClick={() => !disabled && onChange(mode)}
            onKeyDown={(e) => onKeyDown(e, index)}
            className={`rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:text-sm ${
              checked
                ? 'bg-accent-soft text-ink shadow-[inset_0_0_0_1px_var(--color-accent-strong)]'
                : 'text-muted hover:text-ink disabled:opacity-40 disabled:hover:text-muted'
            }`}
          >
            {MODE_LABEL[mode]}
          </button>
        );
      })}
    </div>
  );
}
