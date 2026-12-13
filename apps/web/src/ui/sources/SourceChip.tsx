import type { SourceId } from '@aether/shared';
import { sourceName, type SourceLookup } from './sources';

/**
 * A cited source: its id and name, opening the page in a new tab. An id the session does
 * not know (should not happen) stays plain text.
 */
export function SourceChip({ id, sources }: { id: SourceId; sources: SourceLookup }) {
  const source = sources.get(id);
  if (!source) return <span className="text-[11px] text-faint">{id}</span>;
  const name = sourceName(source);
  return (
    <a
      href={source.url}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="source-chip"
      data-source-id={id}
      title={`${name} — ${source.url} (opens in a new tab)`}
      className="inline-flex max-w-[16rem] min-w-0 items-baseline gap-1 rounded-md border border-line bg-panel-solid/60 px-1.5 py-px text-[11px] text-muted hover:border-accent/50 hover:text-ink"
    >
      <span className="shrink-0 font-mono text-[10px] text-faint">{id}</span>
      <span className="min-w-0 truncate">{name}</span>
    </a>
  );
}

/** A row of source chips with a label, or nothing when there are none. */
export function SourceChips({
  ids,
  sources,
  label = 'Pages',
}: {
  ids: readonly SourceId[];
  sources: SourceLookup;
  label?: string;
}) {
  if (ids.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-1">
      <span className="text-[11px] text-muted">{label}:</span>
      <ul className="contents" aria-label={label}>
        {ids.map((id) => (
          <li key={id} className="min-w-0">
            <SourceChip id={id} sources={sources} />
          </li>
        ))}
      </ul>
    </div>
  );
}
