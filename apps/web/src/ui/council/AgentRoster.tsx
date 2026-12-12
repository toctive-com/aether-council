import type { AgentId, AgentStatus, CouncilConfig } from '@aether/shared';
import { useId, useState } from 'react';

/** Above this, the roster also offers a filter box. */
const FILTER_THRESHOLD = 16;

const STATUS: Record<AgentStatus, { label: string; dot: string }> = {
  idle: { label: 'Idle', dot: 'bg-status-idle' },
  consulting: { label: 'Consulting', dot: 'bg-status-consulting animate-pulse-soft' },
  speaking: { label: 'Speaking', dot: 'bg-status-speaking animate-pulse-soft' },
  listening: { label: 'Listening', dot: 'bg-status-listening' },
  flagged: { label: 'Hand raised', dot: 'bg-status-flagged' },
};

export interface AgentRosterProps {
  council: CouncilConfig;
  /** Live statuses; omitted in previews. */
  statuses?: Readonly<Record<AgentId, AgentStatus>>;
  selectedAgentId: AgentId | null;
  onSelect: (agentId: AgentId | null) => void;
  className?: string;
}

/**
 * Members as full-size, named buttons. In large councils the hall's seats get small (about
 * 19px on a phone at 64 members), so this is the comfortable way to find and select one.
 */
export function AgentRoster({
  council,
  statuses,
  selectedAgentId,
  onSelect,
  className = '',
}: AgentRosterProps) {
  const id = useId();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const agents = council.agents.filter(
    (a) => q === '' || a.name.toLowerCase().includes(q) || a.roleTitle.toLowerCase().includes(q),
  );
  const raised = statuses ? council.agents.filter((a) => statuses[a.id] === 'flagged').length : 0;

  return (
    <section
      aria-labelledby={`${id}-title`}
      data-testid="agent-roster"
      className={`panel flex flex-col gap-2 p-3 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2
          id={`${id}-title`}
          className="text-xs font-semibold tracking-[0.14em] text-faint uppercase"
        >
          Members · {council.agents.length}
        </h2>
        {raised > 0 && <span className="text-xs text-status-flagged">✋ {raised} raised</span>}
        {council.agents.length > FILTER_THRESHOLD && (
          <>
            <label htmlFor={`${id}-filter`} className="sr-only">
              Find a member
            </label>
            <input
              id={`${id}-filter`}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a member…"
              className="ml-auto w-full rounded-md border border-line bg-hall/60 px-2 py-1 text-xs text-ink placeholder:text-faint focus:border-accent-strong focus:outline-none sm:w-48"
            />
          </>
        )}
      </div>
      <ul className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto pr-1">
        {agents.map((agent) => {
          const status = statuses?.[agent.id];
          const selected = agent.id === selectedAgentId;
          return (
            <li key={agent.id}>
              <button
                type="button"
                aria-pressed={selected}
                data-agent-id={agent.id}
                onClick={() => onSelect(selected ? null : agent.id)}
                title={agent.roleTitle}
                className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 py-1 text-xs transition-colors ${
                  selected
                    ? 'border-accent-strong bg-accent-soft text-ink'
                    : 'border-line text-muted hover:border-line-strong hover:text-ink'
                }`}
              >
                <span
                  aria-hidden
                  className="size-2.5 rounded-full"
                  style={{ background: agent.color }}
                />
                <span className="max-w-40 truncate">{agent.name}</span>
                {status && status !== 'idle' && (
                  <>
                    <span aria-hidden className={`size-1.5 rounded-full ${STATUS[status].dot}`} />
                    <span className="sr-only">, {STATUS[status].label}</span>
                  </>
                )}
              </button>
            </li>
          );
        })}
        {agents.length === 0 && (
          <li className="text-xs text-faint">No member matches “{query}”.</li>
        )}
      </ul>
    </section>
  );
}
