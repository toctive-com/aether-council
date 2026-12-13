import { sourceDomain, type CouncilIndex, type SourceView } from '@aether/shared';
import { useId, useState, type JSX } from 'react';
import { sourceAnchor, sourceName, sourceOrigin } from './sources';

/** Sources listed before "Show all": a session with search on can gather dozens. */
const PREVIEW = 8;
/** Characters of page text shown when a source is opened. */
const EXCERPT = 1_500;

export interface SourcesPanelProps {
  sources: readonly SourceView[];
  index: CouncilIndex;
  className?: string;
}

/**
 * The pages this session read: links the user sent and pages the council's web searches
 * found. Each row opens the page, says who brought it in, and shows the text the agents saw.
 */
export function SourcesPanel({ sources, index, className = '' }: SourcesPanelProps): JSX.Element {
  const [showAll, setShowAll] = useState(false);
  const headingId = useId();
  const listId = useId();
  const links = sources.filter((s) => s.origin === 'link').length;
  const found = sources.length - links;
  const hidden = Math.max(0, sources.length - PREVIEW);
  const shown = showAll ? sources : sources.slice(0, PREVIEW);

  return (
    <section
      aria-labelledby={headingId}
      data-testid="sources-panel"
      className={`panel flex flex-col gap-3 p-3 sm:p-4 ${className}`}
    >
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={headingId} className="font-display text-sm font-semibold text-ink">
          Sources
        </h2>
        <p className="text-xs text-muted">
          {[
            links > 0 ? `${links} link${links === 1 ? '' : 's'} you sent` : null,
            found > 0 ? `${found} page${found === 1 ? '' : 's'} found by web search` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
          . Agents cite them by id.
        </p>
      </header>
      <ul id={listId} className="flex flex-col gap-2">
        {shown.map((source) => (
          <SourceRow key={source.sourceId} source={source} index={index} />
        ))}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          aria-expanded={showAll}
          aria-controls={listId}
          onClick={() => setShowAll((v) => !v)}
          className="self-start rounded-md border border-line px-2.5 py-1 text-xs text-muted hover:text-ink"
        >
          {showAll ? 'Show fewer' : `Show all ${sources.length}`}
        </button>
      )}
    </section>
  );
}

function SourceRow({ source, index }: { source: SourceView; index: CouncilIndex }) {
  const failed = source.status === 'failed';
  const name = sourceName(source);
  const excerpt =
    source.text.length > EXCERPT ? `${source.text.slice(0, EXCERPT).trimEnd()}…` : source.text;
  return (
    <li
      id={sourceAnchor(source.sourceId)}
      data-testid="source"
      data-source-id={source.sourceId}
      data-status={source.status}
      className="rounded-lg border border-line bg-panel-raised/60 px-3 py-2"
    >
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="shrink-0 font-mono text-[11px] text-faint">{source.sourceId}</span>
        <a
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          title={`${source.url} (opens in a new tab)`}
          className="min-w-0 truncate text-sm font-medium text-ink hover:text-accent hover:underline"
        >
          {name}
        </a>
        <span className="ml-auto shrink-0 text-[11px] text-faint">{sourceDomain(source.url)}</span>
      </div>
      <p className="mt-0.5 text-xs text-muted">{sourceOrigin(source, index)}</p>
      {failed ? (
        <p className="mt-1 text-xs text-danger">Could not be read: {source.error}</p>
      ) : excerpt ? (
        <details className="mt-1 text-xs">
          <summary className="cursor-pointer text-muted select-none hover:text-ink">
            What the agents read
          </summary>
          <p className="mt-1 max-h-48 overflow-y-auto leading-relaxed whitespace-pre-wrap text-faint">
            {excerpt}
          </p>
        </details>
      ) : (
        <p className="mt-1 text-xs text-faint">The search returned no text for this page.</p>
      )}
    </li>
  );
}
