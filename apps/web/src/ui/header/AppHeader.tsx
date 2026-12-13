import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { AssistantButton } from '../assistant/AssistantButton';
import { AccountMenu } from './AccountMenu';

/** Top command bar: brand on the left, page controls in the middle and on the right. */
export function AppHeader({ center, right }: { center?: ReactNode; right?: ReactNode }) {
  return (
    <header className="panel relative z-20 mx-2 mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 sm:mx-3 sm:px-4">
      <Link
        to="/"
        className="flex items-center gap-2 rounded-md font-display text-sm font-semibold tracking-wide text-ink"
      >
        <svg aria-hidden viewBox="0 0 24 24" className="size-6">
          <circle
            cx="12"
            cy="12"
            r="10"
            fill="none"
            stroke="var(--color-accent)"
            strokeOpacity="0.5"
          />
          <circle cx="12" cy="12" r="4.5" fill="var(--color-accent)" fillOpacity="0.85" />
          {[0, 60, 120, 180, 240, 300].map((deg) => (
            <circle
              key={deg}
              // Rounded: the server and the browser can differ in the last float digit,
              // which would be a hydration mismatch.
              cx={(12 + 8 * Math.cos((deg * Math.PI) / 180)).toFixed(3)}
              cy={(12 + 8 * Math.sin((deg * Math.PI) / 180)).toFixed(3)}
              r="1.4"
              fill="var(--color-ink)"
            />
          ))}
        </svg>
        AetherCouncil
      </Link>
      <nav aria-label="Main" className="flex items-center gap-1 text-sm">
        <Link
          to="/councils"
          className="rounded-md px-2 py-1 text-muted hover:text-ink"
          activeProps={{ className: 'rounded-md px-2 py-1 text-ink' }}
        >
          Councils
        </Link>
        <Link
          to="/sessions"
          className="rounded-md px-2 py-1 text-muted hover:text-ink"
          activeProps={{ className: 'rounded-md px-2 py-1 text-ink' }}
        >
          Sessions
        </Link>
      </nav>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-center gap-2">
        {center}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {right}
        <AssistantButton />
        <AccountMenu />
      </div>
    </header>
  );
}
