import { linkHint } from './sources';

/**
 * Tells the user, under a composer, what will happen to the links in what they typed.
 * Renders nothing when `readsLinks` is unknown or there are no links.
 */
export function LinkHint({
  text,
  readsLinks,
  className = '',
}: {
  text: string;
  readsLinks: boolean | undefined;
  className?: string;
}) {
  const hint = readsLinks === undefined ? null : linkHint(text, readsLinks);
  if (!hint) return null;
  return (
    <p data-testid="link-hint" aria-live="polite" className={`text-[11px] text-faint ${className}`}>
      <LinkIcon /> {hint}
    </p>
  );
}

function LinkIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="mr-0.5 inline size-3 -translate-y-px"
      fill="none"
    >
      <path
        d="M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 013.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 014.5 9l1-1"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}
