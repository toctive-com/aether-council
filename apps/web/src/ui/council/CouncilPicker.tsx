import { Link } from '@tanstack/react-router';
import type { CouncilSummary } from '../../net/api';

export interface CouncilPickerProps {
  councils: readonly CouncilSummary[];
  value: string;
  onChange: (councilId: string) => void;
}

/** Choose which council convenes: built-in presets first, then user councils. */
export function CouncilPicker({ councils, value, onChange }: CouncilPickerProps) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-xs font-semibold tracking-[0.14em] text-faint uppercase">
        Council
      </legend>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
        {councils.map((council) => {
          const checked = council.id === value;
          return (
            <label
              key={council.id}
              className={`flex cursor-pointer flex-col gap-1 rounded-lg border px-3 py-2 transition-colors ${
                checked
                  ? 'border-accent-strong bg-accent-soft'
                  : 'border-line hover:border-line-strong'
              }`}
            >
              <span className="flex items-center gap-2">
                <input
                  type="radio"
                  name="council"
                  value={council.id}
                  checked={checked}
                  onChange={() => onChange(council.id)}
                  className="accent-[var(--color-accent-strong)]"
                />
                <span className="min-w-0 flex-1 text-sm font-medium text-ink">{council.name}</span>
                <span className="shrink-0 text-xs whitespace-nowrap text-faint tabular-nums">
                  {council.agentCount} members
                </span>
              </span>
              <span className="line-clamp-2 pl-6 text-xs text-muted">{council.description}</span>
            </label>
          );
        })}
      </div>
      <Link to="/councils/new" className="self-start pl-1 text-xs text-muted hover:text-ink">
        + Create or import a council
      </Link>
    </fieldset>
  );
}
