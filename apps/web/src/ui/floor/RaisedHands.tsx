import type { AgentId, CouncilIndex, PendingPing, Severity } from '@aether/shared';

const SEVERITY_CLASS: Record<Severity, string> = {
  info: 'text-severity-info',
  notable: 'text-severity-notable',
  critical: 'text-severity-critical',
};

export interface RaisedHandsProps {
  index: CouncilIndex;
  pings: readonly PendingPing[];
  /** Invitations need the open floor. */
  canInvite: boolean;
  /** Dismissing is allowed while the council answers too, but not during the opening round. */
  canDismiss: boolean;
  onInvite: (agentId: AgentId) => void;
  onDismiss: (agentId: AgentId) => void;
}

/** Listeners who raised a hand on their own slice, oldest first. */
export function RaisedHands({
  index,
  pings,
  canInvite,
  canDismiss,
  onInvite,
  onDismiss,
}: RaisedHandsProps) {
  if (pings.length === 0) return null;
  return (
    <section aria-label="Raised hands" className="flex flex-col gap-1.5">
      <h3 className="text-xs font-semibold tracking-[0.12em] text-faint uppercase">
        Raised hands · {pings.length}
      </h3>
      <ul className="flex flex-col gap-1.5">
        {pings.map((ping) => {
          const agent = index.agent(ping.agentId);
          const name = agent?.name ?? ping.agentId;
          return (
            <li
              key={ping.agentId}
              data-testid="raised-hand"
              data-agent-id={ping.agentId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-status-flagged/40 bg-status-flagged/5 px-3 py-2"
            >
              <span aria-hidden className="text-status-flagged">
                ✋
              </span>
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-sm text-ink">
                  {name}{' '}
                  <span className={`text-xs ${SEVERITY_CLASS[ping.severity]}`}>
                    {ping.severity}
                  </span>
                </p>
                <p className="text-xs text-muted">{ping.reasonInScope}</p>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={!canInvite}
                  onClick={() => onInvite(ping.agentId)}
                  aria-label={`Invite ${name} to speak`}
                  className="rounded-md bg-status-flagged/90 px-2.5 py-1 text-xs font-semibold text-hall disabled:opacity-40"
                >
                  Invite
                </button>
                <button
                  type="button"
                  disabled={!canDismiss}
                  onClick={() => onDismiss(ping.agentId)}
                  aria-label={`Dismiss ${name}'s raised hand`}
                  className="rounded-md border border-line px-2.5 py-1 text-xs text-muted hover:text-ink disabled:opacity-40"
                >
                  Dismiss
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
