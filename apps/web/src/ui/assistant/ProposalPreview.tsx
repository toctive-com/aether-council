import type { AgentId, AssistantProposal, CouncilConfig } from '@aether/shared';
import { useState } from 'react';
import { Hall2D } from '../hall/Hall2D';
import { PROPOSAL_STATUS } from './proposal-text';

/**
 * Live preview of the council a proposal would create or change: the 2D hall with idle
 * members, and the roster with what is new or changed.
 */
export function ProposalPreview({ proposal }: { proposal: AssistantProposal | null }) {
  if (!proposal?.after) {
    return (
      <div
        data-testid="assistant-preview"
        data-empty="true"
        className="flex flex-1 flex-col items-center justify-center gap-1 px-6 py-10 text-center"
      >
        <p className="text-sm text-muted">Nothing to preview yet.</p>
        <p className="text-xs text-faint">
          When the assistant proposes a new council or a change to one, it appears here as it would
          look.
        </p>
      </div>
    );
  }
  // A fresh body per proposal: the selected member resets.
  return <PreviewBody key={proposal.id} proposal={proposal} council={proposal.after} />;
}

const BADGE = {
  new: { label: 'New', className: 'border-success/50 text-success' },
  changed: { label: 'Changed', className: 'border-status-speaking/50 text-status-speaking' },
} as const;

function PreviewBody({
  proposal,
  council,
}: {
  proposal: AssistantProposal;
  council: CouncilConfig;
}) {
  const [selected, setSelected] = useState<AgentId | null>(null);
  const status = PROPOSAL_STATUS[proposal.status];
  const isEdit = proposal.kind === 'edit_council';
  const added = new Set(isEdit ? (proposal.diff?.membersAdded.map((m) => m.id) ?? []) : []);
  const changed = new Set(proposal.diff?.membersChanged.map((m) => m.id) ?? []);
  const removed = isEdit ? (proposal.diff?.membersRemoved ?? []) : [];
  const beforeCount = proposal.before?.agents.length ?? null;

  return (
    <div
      data-testid="assistant-preview"
      data-proposal-id={proposal.id}
      className="flex min-h-0 flex-col gap-3"
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 className="font-display text-lg font-semibold text-ink">{council.name}</h3>
        <span className={`text-xs font-medium ${status.text}`}>{status.label}</span>
        <p className="w-full text-xs text-muted" data-testid="preview-counts">
          {isEdit && beforeCount !== null
            ? `Members: ${beforeCount} → ${council.agents.length}`
            : `${council.agents.length} members · new council`}
        </p>
      </div>

      <Hall2D
        council={council}
        agents={{}}
        mode="problem"
        phase={null}
        activeSpeakerId={null}
        spotlightAgentId={null}
        selectedAgentId={selected}
        onSelectAgent={setSelected}
        className="w-full rounded-xl border border-line bg-hall/50 p-1"
      />

      <ul aria-label="Members in this preview" className="flex flex-col gap-1.5">
        {council.agents.map((agent) => {
          const badge = added.has(agent.id)
            ? BADGE.new
            : changed.has(agent.id)
              ? BADGE.changed
              : null;
          const isSelected = agent.id === selected;
          return (
            <li key={agent.id} data-testid="preview-member" data-agent-id={agent.id}>
              <button
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelected(isSelected ? null : agent.id)}
                className={`flex w-full gap-2 rounded-lg border px-2.5 py-2 text-left text-xs ${
                  isSelected
                    ? 'border-accent-strong bg-accent-soft'
                    : 'border-line hover:border-line-strong'
                }`}
              >
                <span
                  aria-hidden
                  className="mt-1 size-2.5 shrink-0 rounded-full"
                  style={{ background: agent.color }}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-ink">{agent.name}</span>
                    <span className="text-muted">{agent.roleTitle}</span>
                    {badge && (
                      <span
                        className={`rounded-full border px-1.5 py-px text-[10px] font-semibold tracking-wide uppercase ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    )}
                  </span>
                  <span className="text-faint">
                    Sub-agents: {agent.subAgents.map((s) => s.name).join(', ')}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {removed.length > 0 && (
        <section aria-label="Removed members" className="flex flex-col gap-1">
          <h4 className="text-[11px] font-semibold tracking-[0.12em] text-faint uppercase">
            Removed
          </h4>
          <ul className="flex flex-wrap gap-1.5">
            {removed.map((member) => (
              <li
                key={member.id}
                data-testid="preview-removed"
                className="inline-flex items-center gap-1.5 rounded-full border border-danger/40 px-2 py-0.5 text-xs text-muted line-through"
              >
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{ background: member.color }}
                />
                {member.name}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
