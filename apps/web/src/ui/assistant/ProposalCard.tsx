import type { AssistantProposal, CouncilConfig } from '@aether/shared';
import { Link } from '@tanstack/react-router';
import { useId, type ReactNode } from 'react';
import { MODE_LABEL } from '../labels';
import { CouncilDiffView } from './CouncilDiffView';
import {
  PROPOSAL_KIND_LABEL,
  PROPOSAL_STATUS,
  STALE_EXPLANATION,
  quotedName,
} from './proposal-text';

export interface ProposalCardProps {
  proposal: AssistantProposal;
  /** This proposal is being confirmed or rejected. */
  deciding: boolean;
  /** Another decision is in flight: actions wait for it. */
  busy: boolean;
  onConfirm: (proposalId: string) => void;
  onReject: (proposalId: string) => void;
  /** Called when one of the card's links is followed. */
  onNavigate?: (() => void) | undefined;
  /** Offered by the full page: show this proposal in the live preview. */
  onPreview?: ((proposalId: string) => void) | undefined;
  previewed?: boolean | undefined;
}

const LINK =
  'rounded-lg border border-line px-2.5 py-1 text-xs text-ink hover:border-line-strong hover:bg-panel-raised';

/** A change the assistant proposes, its preview, and the user's decision. */
export function ProposalCard({
  proposal,
  deciding,
  busy,
  onConfirm,
  onReject,
  onNavigate,
  onPreview,
  previewed = false,
}: ProposalCardProps) {
  const titleId = useId();
  const status = PROPOSAL_STATUS[proposal.status];
  const pending = proposal.status === 'pending';

  return (
    <article
      aria-labelledby={titleId}
      data-testid="proposal-card"
      data-proposal-id={proposal.id}
      data-kind={proposal.kind}
      data-status={proposal.status}
      className="flex flex-col gap-2.5 rounded-xl border border-line bg-hall/50 p-3"
    >
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="rounded-full border border-line px-2 py-0.5 font-semibold tracking-[0.1em] text-faint uppercase">
          {PROPOSAL_KIND_LABEL[proposal.kind]}
        </span>
        <span
          className={`inline-flex items-center gap-1.5 font-medium ${status.text}`}
          data-testid="proposal-status"
        >
          <span aria-hidden className={`size-1.5 rounded-full ${status.dot}`} />
          {status.label}
        </span>
        {onPreview && proposal.after && (
          <button
            type="button"
            aria-pressed={previewed}
            onClick={() => onPreview(proposal.id)}
            className={`ml-auto rounded-md px-2 py-0.5 ${
              previewed ? 'bg-accent-soft text-ink' : 'text-muted hover:text-ink'
            }`}
          >
            {previewed ? 'In preview' : 'Preview'}
          </button>
        )}
      </div>
      <h3 id={titleId} className="font-display text-sm font-semibold text-ink">
        {proposal.summary}
      </h3>

      <ProposalBody proposal={proposal} />

      {proposal.notes.length > 0 && (
        <ul aria-label="Notes" className="flex flex-col gap-0.5 text-xs text-muted">
          {proposal.notes.map((note, i) => (
            <li key={i} className="flex gap-1.5">
              <span aria-hidden className="text-faint">
                •
              </span>
              {note}
            </li>
          ))}
        </ul>
      )}

      {pending ? (
        <div className="flex flex-wrap gap-2 pt-0.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => onConfirm(proposal.id)}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${
              proposal.kind === 'delete_council'
                ? 'bg-danger text-hall hover:bg-danger/85'
                : 'bg-accent-strong text-hall hover:bg-accent'
            }`}
          >
            {proposal.kind === 'delete_council' ? 'Delete council' : 'Confirm'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onReject(proposal.id)}
            className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:border-line-strong disabled:cursor-not-allowed disabled:opacity-60"
          >
            Reject
          </button>
          {deciding && (
            <span role="status" className="self-center text-xs text-muted">
              Working…
            </span>
          )}
        </div>
      ) : (
        <Outcome proposal={proposal} onNavigate={onNavigate} />
      )}
    </article>
  );
}

/* --------------------------------------------------------------------- bodies */

function ProposalBody({ proposal }: { proposal: AssistantProposal }) {
  switch (proposal.kind) {
    case 'create_council':
      return proposal.after ? <CouncilSummary council={proposal.after} /> : null;
    case 'edit_council':
      return proposal.diff ? <CouncilDiffView diff={proposal.diff} after={proposal.after} /> : null;
    case 'delete_council': {
      const council = proposal.before;
      const name = council?.name ?? quotedName(proposal.summary) ?? 'this council';
      const members = council?.agents.length ?? 0;
      return (
        <p className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-ink">
          <span className="font-semibold text-danger">Warning: </span>
          Deleting “{name}” removes the council and its {members}{' '}
          {members === 1 ? 'member' : 'members'}. This cannot be undone.
        </p>
      );
    }
    case 'start_session': {
      const session = proposal.session;
      if (!session) return null;
      return (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          <dt className="text-faint">Council</dt>
          <dd className="text-ink">{quotedName(proposal.summary) ?? session.councilId}</dd>
          <dt className="text-faint">Mode</dt>
          <dd className="text-ink">{MODE_LABEL[session.mode]}</dd>
          <dt className="text-faint">Prompt</dt>
          <dd className="break-words whitespace-pre-wrap text-ink">{session.prompt}</dd>
        </dl>
      );
    }
  }
}

/** A new council, compactly: members with their colour, role, lanes and sub-agents. */
function CouncilSummary({ council }: { council: CouncilConfig }) {
  return (
    <div className="flex flex-col gap-1.5 text-xs">
      <p className="text-ink">
        <span className="font-semibold">{council.name}</span>
        {council.description && <span className="text-muted"> — {council.description}</span>}
      </p>
      <p className="text-[11px] font-semibold tracking-[0.12em] text-faint uppercase">
        Members · {council.agents.length}
      </p>
      <ul className="flex flex-col gap-1.5">
        {council.agents.map((agent) => (
          <li key={agent.id} className="flex gap-2">
            <span
              aria-hidden
              className="mt-1 size-2 shrink-0 rounded-full"
              style={{ background: agent.color }}
            />
            <div className="min-w-0">
              <p>
                <span className="font-medium text-ink">{agent.name}</span>{' '}
                <span className="text-muted">{agent.roleTitle}</span>
              </p>
              {agent.scope.in.length > 0 && (
                <p className="text-faint">Lanes: {agent.scope.in.map((l) => l.label).join(', ')}</p>
              )}
              {agent.subAgents.length > 0 && (
                <p className="text-faint">
                  Sub-agents: {agent.subAgents.map((s) => s.name).join(', ')}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* -------------------------------------------------------------------- outcome */

function Outcome({
  proposal,
  onNavigate,
}: {
  proposal: AssistantProposal;
  onNavigate: (() => void) | undefined;
}) {
  const navigate = () => onNavigate?.();
  switch (proposal.status) {
    case 'rejected':
      return <p className="text-xs text-muted">You rejected this; nothing was changed.</p>;
    case 'stale':
      return <p className="text-xs text-status-flagged">{STALE_EXPLANATION}</p>;
    case 'failed':
      return (
        <p className="text-xs text-danger">
          {proposal.result?.error ?? 'This could not be applied.'}
        </p>
      );
    case 'pending':
      return null;
    case 'applied':
      break;
  }

  const result = proposal.result;
  const links: ReactNode[] = [];
  if (proposal.kind === 'start_session' && result?.sessionId) {
    const sessionId = result.sessionId;
    links.push(
      <Link
        key="open"
        to="/sessions/$sessionId"
        params={{ sessionId }}
        onClick={navigate}
        className={LINK}
      >
        Open session
      </Link>,
      <Link
        key="replay"
        to="/sessions/$sessionId/replay"
        params={{ sessionId }}
        onClick={navigate}
        aria-label="Replay session"
        className={LINK}
      >
        Replay
      </Link>,
    );
  }
  const councilId = result?.councilId ?? proposal.councilId;
  if ((proposal.kind === 'create_council' || proposal.kind === 'edit_council') && councilId) {
    const name = proposal.after?.name ?? councilId;
    links.push(
      <Link
        key="council"
        to="/councils/$councilId"
        params={{ councilId }}
        onClick={navigate}
        aria-label={`Open council ${name}`}
        className={LINK}
      >
        Open council
      </Link>,
      <Link
        key="edit"
        to="/councils/$councilId/edit"
        params={{ councilId }}
        onClick={navigate}
        aria-label={`Edit ${name}`}
        className={LINK}
      >
        Edit
      </Link>,
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {proposal.kind === 'delete_council' && (
        <p className="text-xs text-muted">The council was deleted.</p>
      )}
      {links}
    </div>
  );
}
