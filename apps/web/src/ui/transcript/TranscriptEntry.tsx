import {
  formatDeferralLine,
  headNameOf,
  type AgentEntry,
  type AgentId,
  type ChallengeEntry,
  type CouncilIndex,
  type DeferralEntry,
  type FindingEntry,
  type HeadActionEntry,
  type HeadDirectiveEntry,
  type MessageId,
  type PingEntry,
  type Severity,
  type TranscriptEntry,
  type TurnKind,
  type UserEntry,
} from '@aether/shared';
import { memo, type CSSProperties, type ReactNode } from 'react';
import { SourceChips } from '../sources/SourceChip';
import type { SourceLookup } from '../sources/sources';

const TURN_LABEL: Record<TurnKind, string> = {
  position: 'Position',
  challenge: 'Challenge',
  defense: 'Defense',
  plan_contribution: 'Plan',
  spotlight_reply: 'Reply',
  invited: 'Invited',
};

const SEVERITY_PILL: Record<Severity, string> = {
  info: 'border-severity-info/40 bg-severity-info/10 text-severity-info',
  notable: 'border-severity-notable/40 bg-severity-notable/10 text-severity-notable',
  critical: 'border-severity-critical/45 bg-severity-critical/12 text-severity-critical',
};

/** Fallback colour for an agent id the council does not know (should not happen). */
const UNKNOWN_COLOR = 'var(--color-faint)';

export interface TranscriptEntryProps {
  entry: TranscriptEntry;
  council: CouncilIndex;
  /** The session's sources, for the pages agents and sub-agents cite. */
  sources: SourceLookup;
  /** Name of the agent an agent entry replies to, when it replies to one. */
  replyToName: string | null;
  /** Whether the replied-to entry is in the current list (so jumping to it is possible). */
  replyTargetVisible: boolean;
  highlighted: boolean;
  onSelectAgent: (agentId: AgentId) => void;
  onJumpTo: (messageId: MessageId) => void;
}

/**
 * One transcript row. Memoised on props: the shared reducer replaces only the entry that
 * changed, so a streamed token re-renders just the message being spoken.
 */
export const TranscriptEntryView = memo(function TranscriptEntryView(props: TranscriptEntryProps) {
  const { entry } = props;
  switch (entry.kind) {
    case 'agent':
      return <AgentMessage {...props} entry={entry} />;
    case 'user':
      return <UserMessage entry={entry} council={props.council} highlighted={props.highlighted} />;
    case 'deferral':
      return <DeferralLine entry={entry} council={props.council} />;
    case 'challenge':
      return <ChallengeLine entry={entry} council={props.council} />;
    case 'ping':
      return <PingLine entry={entry} council={props.council} />;
    case 'finding':
      return <FindingRow entry={entry} council={props.council} sources={props.sources} />;
    case 'head_directive':
      return (
        <HeadDirective entry={entry} council={props.council} highlighted={props.highlighted} />
      );
    case 'head_action':
      return <HeadActionLine entry={entry} council={props.council} />;
  }
});

/* ------------------------------------------------------------------ shared bits */

function agentName(council: CouncilIndex, id: AgentId): string {
  return council.agent(id)?.name ?? id;
}

function agentColor(council: CouncilIndex, id: AgentId): string {
  return council.agent(id)?.color ?? UNKNOWN_COLOR;
}

function scopeLabel(council: CouncilIndex, tag: string): string {
  return council.scopeItem(tag)?.label ?? tag;
}

function EntryShell({
  entry,
  messageId,
  className,
  style,
  highlighted = false,
  busy,
  children,
}: {
  entry: TranscriptEntry;
  messageId?: MessageId | undefined;
  className: string;
  style?: CSSProperties;
  highlighted?: boolean;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <article
      data-testid="transcript-entry"
      data-kind={entry.kind}
      data-message-id={messageId}
      data-agent-id={entry.kind === 'agent' ? entry.agentId : undefined}
      data-turn={entry.kind === 'agent' ? entry.turnKind : undefined}
      data-highlighted={highlighted || undefined}
      aria-busy={busy}
      className={`min-w-0 break-words transition-shadow duration-300 ${className} ${
        highlighted ? 'ring-2 ring-accent/70 ring-offset-2 ring-offset-panel-solid' : ''
      }`}
      style={style}
    >
      {children}
    </article>
  );
}

function SeverityPill({ severity }: { severity: Severity }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-1.5 py-px text-[10px] font-semibold tracking-wide uppercase ${SEVERITY_PILL[severity]}`}
    >
      {severity}
    </span>
  );
}

function Dot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="inline-block size-2 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
    />
  );
}

/* ---------------------------------------------------------------- agent message */

function AgentMessage({
  entry,
  council,
  sources,
  replyToName,
  replyTargetVisible,
  highlighted,
  onSelectAgent,
  onJumpTo,
}: TranscriptEntryProps & { entry: AgentEntry }) {
  const agent = council.agent(entry.agentId);
  const color = agent?.color ?? UNKNOWN_COLOR;
  const name = agent?.name ?? entry.agentId;
  const subAgents = entry.citationsToSubAgents.map((id) => council.subAgent(id)?.name ?? id);
  const pages = entry.citationsToSources;
  const replyTo = entry.inReplyToMessageId;

  return (
    <EntryShell
      entry={entry}
      messageId={entry.messageId}
      highlighted={highlighted}
      busy={entry.streaming}
      className="rounded-lg border border-l-[3px] border-line bg-panel-raised/70 py-2.5 pr-3 pl-3"
      style={{ borderLeftColor: color }}
    >
      <header className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <button
          type="button"
          onClick={() => onSelectAgent(entry.agentId)}
          className="min-w-0 truncate rounded-sm text-left text-[13px] font-semibold hover:underline"
          style={{ color }}
          title={`Show ${name} and its sub-agents`}
        >
          {name}
        </button>
        {agent && <span className="min-w-0 truncate text-xs text-faint">{agent.roleTitle}</span>}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {entry.isSpotlightDiscussion && (
            <span
              className="rounded-full border border-accent/40 px-1.5 py-px text-[10px] font-medium text-accent"
              title="Spotlight discussion with you"
            >
              1-on-1
            </span>
          )}
          <span className="text-[10px] font-medium tracking-wider text-muted uppercase">
            {TURN_LABEL[entry.turnKind]}
          </span>
        </span>
      </header>

      {replyTo !== null && (
        <p className="mt-0.5 text-xs text-faint">
          {replyTargetVisible ? (
            <button
              type="button"
              onClick={() => onJumpTo(replyTo)}
              className="rounded-sm text-muted hover:text-accent hover:underline"
            >
              ↩ in reply to {replyToName ?? 'an earlier message'}
            </button>
          ) : (
            <span>↩ in reply to {replyToName ?? 'an earlier message'}</span>
          )}
        </p>
      )}

      <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-wrap text-ink">
        {entry.text}
        {entry.streaming && (
          <span
            aria-hidden
            data-testid="streaming-caret"
            className="ml-0.5 inline-block h-[1.05em] w-[2px] translate-y-[3px] animate-pulse-soft rounded-full motion-reduce:animate-none"
            style={{ backgroundColor: color }}
          />
        )}
        {entry.cutShort && (
          <span data-testid="cut-short" className="ml-1 text-xs text-faint italic">
            — cut short when the session ended
          </span>
        )}
      </p>

      {(entry.scopeTags.length > 0 || subAgents.length > 0 || pages.length > 0) && (
        <footer className="mt-2 flex flex-col gap-1.5">
          {entry.scopeTags.length > 0 && (
            <ul className="flex flex-wrap gap-1" aria-label="Scope">
              {entry.scopeTags.map((tag) => (
                <li
                  key={tag}
                  title={tag}
                  className="max-w-full truncate rounded-md border border-line bg-panel-solid/60 px-1.5 py-px text-[11px] text-muted"
                >
                  {scopeLabel(council, tag)}
                </li>
              ))}
            </ul>
          )}
          {subAgents.length > 0 && (
            <p className="text-[11px] leading-snug text-faint">
              <span className="text-muted">Sub-agents:</span> {subAgents.join(', ')}
            </p>
          )}
          <SourceChips ids={pages} sources={sources} />
        </footer>
      )}
    </EntryShell>
  );
}

/* ----------------------------------------------------------------- user message */

function UserMessage({
  entry,
  council,
  highlighted,
}: {
  entry: UserEntry;
  council: CouncilIndex;
  highlighted: boolean;
}) {
  const target = entry.targetAgentId === null ? 'Council' : agentName(council, entry.targetAgentId);
  return (
    <EntryShell
      entry={entry}
      messageId={entry.messageId}
      highlighted={highlighted}
      className="ml-auto flex w-fit max-w-[88%] flex-col items-end"
    >
      <p className="mb-1 text-[11px] text-faint">
        You <span aria-hidden>→</span>
        <span className="sr-only">to</span> <span className="text-muted">{target}</span>
      </p>
      <div className="max-w-full rounded-2xl rounded-br-md border border-accent/30 bg-accent-soft px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap text-ink">
        {entry.text}
      </div>
      {entry.mentions.length > 0 && (
        <ul className="mt-1 flex flex-wrap justify-end gap-1" aria-label="Mentions">
          {entry.mentions.map((m) => (
            <li
              key={m}
              className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-line px-1.5 py-px text-[11px] text-muted"
            >
              {m !== 'all' && <Dot color={agentColor(council, m)} />}@
              {m === 'all' ? 'all' : agentName(council, m)}
            </li>
          ))}
        </ul>
      )}
    </EntryShell>
  );
}

/* ----------------------------------------------------------------- compact lines */

const LINE = 'flex min-w-0 items-start gap-2 px-1 text-xs leading-snug';

function ArrowIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="mt-px size-3.5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 4v3.5A2.5 2.5 0 0 0 5.5 10H13" />
      <path d="m10 7 3 3-3 3" />
    </svg>
  );
}

/**
 * Cross-examination marker. A text badge rather than a glyph: at this size crossed swords
 * read as a close "×".
 */
function ChallengeBadge() {
  return (
    <span
      aria-hidden
      className="mt-px shrink-0 rounded border border-line-strong px-1 text-[10px] leading-4 font-semibold tracking-wider text-ink"
    >
      VS
    </span>
  );
}

function AgentRef({ council, id }: { council: CouncilIndex; id: AgentId }) {
  return (
    <span className="font-medium" style={{ color: agentColor(council, id) }}>
      {agentName(council, id)}
    </span>
  );
}

function DeferralLine({ entry, council }: { entry: DeferralEntry; council: CouncilIndex }) {
  return (
    <EntryShell entry={entry} messageId={entry.messageId} className={`${LINE} text-faint`}>
      <ArrowIcon />
      <p className="min-w-0">
        <AgentRef council={council} id={entry.agentId} />
        {': '}
        <span className="italic">
          {formatDeferralLine(agentName(council, entry.toAgentId), entry.topic)}
        </span>
      </p>
    </EntryShell>
  );
}

function ChallengeLine({ entry, council }: { entry: ChallengeEntry; council: CouncilIndex }) {
  return (
    <EntryShell
      entry={entry}
      className={`${LINE} rounded-md border border-dashed border-line-strong/70 py-1.5 text-muted`}
    >
      <ChallengeBadge />
      <p className="min-w-0">
        <AgentRef council={council} id={entry.challengerId} /> challenges{' '}
        <AgentRef council={council} id={entry.targetAgentId} /> on{' '}
        <span className="text-ink" title={entry.intersectingTag}>
          {scopeLabel(council, entry.intersectingTag)}
        </span>
      </p>
    </EntryShell>
  );
}

function PingLine({ entry, council }: { entry: PingEntry; council: CouncilIndex }) {
  return (
    <EntryShell
      entry={entry}
      className={`${LINE} rounded-md bg-status-flagged/8 py-1.5 text-status-flagged`}
    >
      <span aria-hidden className="shrink-0">
        ✋
      </span>
      <p className="min-w-0">
        <span className="font-medium">{agentName(council, entry.agentId)}</span> raised a hand (
        {entry.severity}): <span className="text-ink/85">{entry.reasonInScope}</span>
      </p>
    </EntryShell>
  );
}

/* ------------------------------------------------------------- Head of Council */

/** The Head's crown glyph, shared by its transcript entries. */
export function HeadGlyph({ className = 'size-3.5' }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
    >
      <path d="M2.5 12.5h11M3 11 2 4.5l3.5 3L8 3l2.5 4.5 3.5-3-1 6.5z" />
    </svg>
  );
}

/** The Head of Council addressing members: a message in the shared transcript. */
function HeadDirective({
  entry,
  council,
  highlighted,
}: {
  entry: HeadDirectiveEntry;
  council: CouncilIndex;
  highlighted: boolean;
}) {
  const everyone = entry.targetAgentIds.length === council.agentIds.length;
  return (
    <EntryShell
      entry={entry}
      messageId={entry.messageId}
      highlighted={highlighted}
      className="rounded-lg border border-head/35 bg-head/8 px-3 py-2"
    >
      <p className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-faint">
        <span className="inline-flex items-center gap-1 font-semibold text-head">
          <HeadGlyph className="size-3" />
          {headNameOf(council.council)}
        </span>
        <span aria-hidden>→</span>
        <span className="sr-only">to </span>
        {everyone ? (
          <span className="text-muted">the whole council</span>
        ) : (
          entry.targetAgentIds.map((id, i) => (
            <span key={id}>
              <AgentRef council={council} id={id} />
              {i < entry.targetAgentIds.length - 1 ? ',' : ''}
            </span>
          ))
        )}
      </p>
      <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap text-ink">{entry.text}</p>
    </EntryShell>
  );
}

/** A floor action the Head took (a 1-on-1, an invitation, a pause…). */
function HeadActionLine({ entry, council }: { entry: HeadActionEntry; council: CouncilIndex }) {
  return (
    <EntryShell entry={entry} className={`${LINE} text-head`}>
      <HeadGlyph />
      <p className="min-w-0">
        <span className="font-medium">{headNameOf(council.council)}</span>
        {': '}
        <span className="text-muted">{entry.note}</span>
      </p>
    </EntryShell>
  );
}

function FindingRow({
  entry,
  council,
  sources,
}: {
  entry: FindingEntry;
  council: CouncilIndex;
  sources: SourceLookup;
}) {
  const sub = council.subAgent(entry.subAgentId);
  return (
    <EntryShell
      entry={entry}
      className="ml-3 rounded-md border border-line/80 bg-panel-solid/50 px-2.5 py-2 text-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <Dot color={agentColor(council, entry.agentId)} />
        <span className="min-w-0 truncate font-medium text-ink">
          {sub?.name ?? entry.subAgentId}
        </span>
        <span className="ml-auto">
          <SeverityPill severity={entry.severity} />
        </span>
      </div>
      <p className="mt-1 leading-snug text-muted">{entry.findingSummary}</p>
      {entry.sourceIds.length > 0 && (
        <div className="mt-1.5">
          <SourceChips ids={entry.sourceIds} sources={sources} />
        </div>
      )}
    </EntryShell>
  );
}
