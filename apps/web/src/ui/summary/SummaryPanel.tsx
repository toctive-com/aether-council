import type {
  AgentId,
  CitedPoint,
  CouncilIndex,
  CouncilSummary,
  HeadView,
  MessageId,
  SessionView,
} from '@aether/shared';
import { useId, useState, type JSX } from 'react';
import { splitCitations } from '../head/citations';
import { SourceChip } from '../sources/SourceChip';
import { sourceLookup } from '../sources/sources';

/** Member sections shown before "Show all" — keeps a 64-seat council's summary scannable. */
const SECTIONS_PREVIEW = 6;

export interface SummaryPanelProps {
  summary: CouncilSummary;
  index: CouncilIndex;
  /** Resolves citation authors; citations are message ids in this view's transcript. */
  view: Pick<SessionView, 'transcript' | 'messageIndex' | 'sources'>;
  /** Shows a cited message in the transcript. */
  onShowMessage: (messageId: MessageId) => void;
  /** The Head of Council's most recent summary, shown first when there is one. */
  headSummary?: { name: string; summary: NonNullable<HeadView['latestSummary']> } | null;
  className?: string;
}

/**
 * The council's synthesis: the chair's overview, then each member's position. Every point
 * restates transcript messages, and each citation opens the message it comes from.
 */
export function SummaryPanel({
  summary,
  index,
  view,
  onShowMessage,
  headSummary = null,
  className = '',
}: SummaryPanelProps): JSX.Element {
  const [showAll, setShowAll] = useState(false);
  const headingId = useId();
  const sectionsId = useId();
  const hidden = Math.max(0, summary.sections.length - SECTIONS_PREVIEW);
  const sections = showAll ? summary.sections : summary.sections.slice(0, SECTIONS_PREVIEW);

  const author = (messageId: MessageId): string | null => {
    const at = view.messageIndex[messageId];
    const entry = at === undefined ? undefined : view.transcript[at];
    if (entry?.kind === 'agent') return index.agent(entry.agentId)?.name ?? entry.agentId;
    if (entry?.kind === 'user') return 'You';
    if (entry?.kind === 'head_directive') return headSummary?.name ?? null;
    return null;
  };

  const points = (list: readonly CitedPoint[]) => (
    <ul className="flex flex-col gap-1.5">
      {list.map((point, i) => (
        <SummaryPoint
          // Points are immutable once synthesized; text + position is unique within a list.
          key={`${i}:${point.text}`}
          point={point}
          author={author}
          onShowMessage={onShowMessage}
        />
      ))}
    </ul>
  );

  return (
    <section
      aria-labelledby={headingId}
      data-testid="summary-panel"
      className={`panel flex flex-col gap-3 p-3 sm:p-4 ${className}`}
    >
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={headingId} className="font-display text-sm font-semibold text-ink">
          Council summary
        </h2>
        <p className="text-xs text-muted">
          Every point restates the messages it cites. Open a citation to read it in the transcript.
        </p>
      </header>

      {headSummary && (
        <div
          data-testid="summary-head"
          className="flex flex-col gap-1.5 rounded-lg border border-head/30 bg-head/6 p-2.5"
        >
          <h3 className="text-xs font-semibold tracking-[0.12em] text-head uppercase">
            Latest from {headSummary.name}
          </h3>
          <p className="text-sm leading-relaxed whitespace-pre-wrap text-ink">
            {splitCitations(headSummary.summary.text).map((part, i) => {
              if (part.kind === 'text') return <span key={i}>{part.text}</span>;
              if (part.kind === 'source')
                return (
                  <span key={i} className="mx-0.5 inline-block align-baseline">
                    <SourceChip id={part.sourceId} sources={sourceLookup(view.sources)} />
                  </span>
                );
              const who = author(part.messageId);
              return who === null ? (
                <span key={i}>[{part.messageId}]</span>
              ) : (
                <button
                  key={i}
                  type="button"
                  onClick={() => onShowMessage(part.messageId)}
                  className="mx-0.5 rounded px-1 align-baseline text-[11px] text-head underline decoration-head/40 underline-offset-2 hover:text-ink"
                >
                  {who}
                </button>
              );
            })}
          </p>
          <p className="text-[11px] text-faint">
            Ask {headSummary.name} again for an updated summary.
          </p>
        </div>
      )}

      {summary.chair.length > 0 && (
        <div data-testid="summary-chair" className="flex flex-col gap-1.5">
          <h3 className="text-xs font-semibold tracking-[0.12em] text-faint uppercase">
            Chair&rsquo;s overview
          </h3>
          {points(summary.chair)}
        </div>
      )}

      {summary.sections.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold tracking-[0.12em] text-faint uppercase">
            Member positions
          </h3>
          <div id={sectionsId} className="grid gap-2 sm:grid-cols-2">
            {sections.map((section) => (
              <MemberSection
                key={section.ownerAgentId}
                ownerAgentId={section.ownerAgentId}
                index={index}
              >
                {points(section.points)}
              </MemberSection>
            ))}
          </div>
          {hidden > 0 && (
            <button
              type="button"
              aria-expanded={showAll}
              aria-controls={sectionsId}
              onClick={() => setShowAll((v) => !v)}
              className="self-start rounded-md px-1 text-xs font-medium text-accent hover:underline"
            >
              {showAll ? 'Show fewer members' : `Show all ${summary.sections.length} members`}
            </button>
          )}
        </div>
      )}

      {summary.chair.length === 0 && summary.sections.length === 0 && (
        <p className="text-sm text-muted">No member made a claim this round.</p>
      )}
    </section>
  );
}

function MemberSection({
  ownerAgentId,
  index,
  children,
}: {
  ownerAgentId: AgentId;
  index: CouncilIndex;
  children: JSX.Element;
}) {
  const agent = index.agent(ownerAgentId);
  return (
    <article
      data-testid="summary-section"
      data-owner={ownerAgentId}
      className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-line p-2.5"
      style={{ boxShadow: `inset 3px 0 0 ${agent?.color ?? 'transparent'}` }}
    >
      <h4 className="flex min-w-0 items-center gap-2 pl-1 text-xs font-medium text-ink">
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: agent?.color }}
        />
        <span className="truncate">{agent?.name ?? ownerAgentId}</span>
      </h4>
      <div className="pl-1">{children}</div>
    </article>
  );
}

function SummaryPoint({
  point,
  author,
  onShowMessage,
}: {
  point: CitedPoint;
  author: (messageId: MessageId) => string | null;
  onShowMessage: (messageId: MessageId) => void;
}) {
  const labels = citationLabels(point.messageIds, author);
  return (
    <li data-testid="summary-point" className="text-sm leading-snug text-ink">
      <span>{point.text}</span>{' '}
      <span className="inline-flex flex-wrap gap-1 align-baseline">
        {point.messageIds.map((messageId, i) => {
          const label = labels[i]!;
          return (
            <button
              key={`${i}:${messageId}`}
              type="button"
              data-testid="summary-citation"
              data-message-id={messageId}
              aria-label={`Show ${label.full} in the transcript`}
              title={`Show ${label.full} in the transcript`}
              onClick={() => onShowMessage(messageId)}
              className="rounded-full border border-line px-1.5 py-px text-[11px] text-muted hover:border-accent/60 hover:text-accent"
            >
              {label.short}
            </button>
          );
        })}
      </span>
    </li>
  );
}

/**
 * Chip text per citation: the author's name, numbered when one point cites the same author
 * twice. `full` is the accessible phrase ("Security & Risk's message").
 */
function citationLabels(
  messageIds: readonly MessageId[],
  author: (messageId: MessageId) => string | null,
): { short: string; full: string }[] {
  const names = messageIds.map((id) => author(id) ?? 'Message');
  const totals = new Map<string, number>();
  for (const n of names) totals.set(n, (totals.get(n) ?? 0) + 1);
  const seen = new Map<string, number>();
  return names.map((name) => {
    const nth = (seen.get(name) ?? 0) + 1;
    seen.set(name, nth);
    const numbered = (totals.get(name) ?? 0) > 1;
    const short = numbered ? `${name} ${nth}` : name;
    const owner = name === 'You' ? 'your' : name === 'Message' ? 'the cited' : `${name}'s`;
    return { short, full: `${owner} message${numbered ? ` ${nth}` : ''}` };
  });
}
