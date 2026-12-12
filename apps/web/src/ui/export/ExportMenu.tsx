import { useEffect, useRef, useState } from 'react';
import { sessionExportUrl } from '../../net/api';

const EXPORT_FORMATS = [
  { format: 'json', label: 'JSON archive', hint: 'Full event log; replayable' },
  { format: 'md', label: 'Markdown', hint: 'Readable transcript' },
  { format: 'html', label: 'HTML', hint: 'Self-contained page' },
] as const;

/** Inline download links, for lists. The server names the files. */
export function ExportLinks({ sessionId }: { sessionId: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className="text-faint">Download</span>
      {EXPORT_FORMATS.map(({ format, label }) => (
        <a
          key={format}
          href={sessionExportUrl(sessionId, format)}
          download
          // The visible text (JSON, MD, HTML) must be part of the name (WCAG 2.5.3).
          aria-label={`Download ${format.toUpperCase()} (${label})`}
          data-testid={`export-${format}`}
          className="rounded-md px-1.5 py-1 text-muted uppercase hover:text-ink"
        >
          {format}
        </a>
      ))}
    </span>
  );
}

/** Compact "Export" disclosure for the session header. */
export function ExportMenu({ sessionId }: { sessionId: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);

  // Behave like a menu: Escape or a click/focus elsewhere closes it.
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const root = ref.current;
      if (!root || (event.target instanceof Node && root.contains(event.target))) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      ref.current?.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <details
      ref={ref}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="relative"
      data-testid="export-menu"
    >
      <summary className="cursor-pointer list-none rounded-full border border-line px-2.5 py-1 text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
        Export
      </summary>
      <ul className="panel absolute top-full left-0 z-30 mt-1 flex w-56 flex-col p-1 shadow-lg">
        {EXPORT_FORMATS.map(({ format, label, hint }) => (
          <li key={format}>
            <a
              href={sessionExportUrl(sessionId, format)}
              download
              data-testid={`export-${format}`}
              className="flex flex-col rounded-md px-3 py-2 hover:bg-accent-soft"
            >
              <span className="text-sm text-ink">{label}</span>
              <span className="text-xs text-faint">{hint}</span>
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
