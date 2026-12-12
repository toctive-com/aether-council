import {
  indexCouncil,
  type AgentId,
  type AgentStatus,
  type CouncilConfig,
  type SubAgentView,
} from '@aether/shared';
import { useMemo, type ReactNode } from 'react';

const STATUS_LABEL: Record<AgentStatus, string> = {
  idle: 'Idle',
  consulting: 'Consulting sub-agents',
  speaking: 'Speaking',
  listening: 'Listening',
  flagged: 'Hand raised',
};

const SUB_STATUS: Record<SubAgentView['status'], string> = {
  idle: 'Waiting',
  working: 'Working',
  done: 'Reported',
};

export interface AgentCardProps {
  council: CouncilConfig;
  agentId: AgentId;
  status?: AgentStatus;
  /** This member is in a 1-on-1 with the user (shown instead of "Idle"). */
  spotlit?: boolean;
  subAgents?: readonly SubAgentView[];
  onClose?: () => void;
  /** Extra controls for this member (e.g. start a 1-on-1), shown under the summary. */
  actions?: ReactNode;
  className?: string;
}

/** A council member's strict lane: in-scope tags, the out-of-scope wall, and its private squad. */
export function AgentCard({
  council,
  agentId,
  status,
  subAgents,
  spotlit = false,
  onClose,
  actions,
  className = '',
}: AgentCardProps) {
  const index = useMemo(() => indexCouncil(council), [council]);
  const agent = index.agent(agentId);
  if (!agent) return null;
  const subStatus = new Map(subAgents?.map((s) => [s.id, s]));

  return (
    <section
      aria-label={`${agent.name} details`}
      data-testid="agent-card"
      className={`panel flex flex-col gap-3 p-4 ${className}`}
    >
      <header className="flex items-start gap-3">
        <span
          aria-hidden
          className="mt-1 size-3 shrink-0 rounded-full"
          style={{ background: agent.color }}
        />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-base font-semibold text-ink">{agent.name}</h2>
          <p className="text-xs text-muted">
            {agent.roleTitle}
            {status && (
              <>
                {' '}
                ·{' '}
                <span data-testid="agent-card-status">
                  {spotlit && status === 'idle' ? 'In a 1-on-1 with you' : STATUS_LABEL[status]}
                </span>
              </>
            )}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close agent details"
            className="rounded-md px-2 text-lg leading-none text-muted hover:text-ink"
          >
            ×
          </button>
        )}
      </header>
      <p className="text-sm text-muted">{agent.scope.summary}</p>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}

      <div>
        <h3 className="mb-1.5 text-xs font-semibold tracking-[0.12em] text-faint uppercase">
          In scope
        </h3>
        <ul className="flex flex-wrap gap-1.5">
          {agent.scope.in.map((item) => (
            <li
              key={item.tag}
              title={item.tag}
              className="rounded-full border border-line px-2 py-0.5 text-xs text-ink"
            >
              {item.label}
            </li>
          ))}
        </ul>
      </div>

      {agent.scope.out.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-xs font-semibold tracking-[0.12em] text-faint uppercase">
            Out of scope · defers to
          </h3>
          <ul className="flex flex-col gap-1 text-xs">
            {agent.scope.out.map((rule) => (
              <li key={rule.topic} className="flex gap-2 text-muted">
                <span className="min-w-0 flex-1">{rule.topic}</span>
                <span className="shrink-0 text-ink">
                  → {index.agent(rule.deferTo)?.name ?? rule.deferTo}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h3 className="mb-1.5 text-xs font-semibold tracking-[0.12em] text-faint uppercase">
          Private sub-agents
        </h3>
        <ul className="flex flex-col gap-2">
          {agent.subAgents.map((sub) => {
            const live = subStatus.get(sub.id);
            return (
              <li
                key={sub.id}
                data-testid="agent-card-subagent"
                className="rounded-lg border border-line px-2.5 py-2"
              >
                <div className="flex items-center gap-2 text-sm text-ink">
                  <span className="min-w-0 flex-1 truncate">{sub.name}</span>
                  {live && (
                    <span
                      className={`text-xs ${live.status === 'working' ? 'animate-pulse-soft text-status-consulting' : 'text-faint'}`}
                    >
                      {SUB_STATUS[live.status]}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted">{live?.findingSummary ?? sub.task}</p>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
