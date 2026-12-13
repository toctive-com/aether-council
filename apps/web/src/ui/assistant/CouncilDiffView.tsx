import {
  DEFAULT_HEAD_NAME,
  WEB_SEARCH_LABELS,
  type CouncilConfig,
  type CouncilDiff,
  type FieldChange,
  type MemberChange,
} from '@aether/shared';
import type { ReactNode } from 'react';
import { fieldLabel } from './proposal-text';

type ChangeKind = 'added' | 'removed' | 'changed';

const MARK: Record<ChangeKind, { symbol: string; label: string; className: string }> = {
  added: { symbol: '+', label: 'Added', className: 'text-success' },
  removed: { symbol: '−', label: 'Removed', className: 'text-danger' },
  changed: { symbol: '~', label: 'Changed', className: 'text-status-speaking' },
};

/** The change's symbol; its meaning is spelled out for screen readers, never colour only. */
function Mark({ kind }: { kind: ChangeKind }) {
  const mark = MARK[kind];
  return (
    <>
      <span
        aria-hidden
        className={`inline-block w-3 shrink-0 font-mono font-bold ${mark.className}`}
      >
        {mark.symbol}
      </span>
      <span className="sr-only">{mark.label}: </span>
    </>
  );
}

function Line({ kind, children }: { kind: ChangeKind; children: ReactNode }) {
  return (
    <li className="flex items-baseline gap-1.5" data-change={kind}>
      <Mark kind={kind} />
      <span className="min-w-0 break-words">{children}</span>
    </li>
  );
}

const MODEL_FIELDS: ReadonlySet<string> = new Set([
  'model',
  'membersModel',
  'subAgentsModel',
  'headModel',
]);

/**
 * A missing value: an unset model is inherited, the Head's name is the default one, web
 * search is off.
 */
const shown = (field: string, value: string | null) => {
  if (value !== null && value !== '') return value;
  if (MODEL_FIELDS.has(field)) return '(inherited)';
  if (field === 'webSearch') return WEB_SEARCH_LABELS.off;
  return field === 'headName' ? `(${DEFAULT_HEAD_NAME})` : '(none)';
};

function FieldLine({ change, prefix }: { change: FieldChange; prefix?: string }) {
  return (
    <Line kind="changed">
      {prefix && <span className="text-muted">{prefix} · </span>}
      <span className="text-muted">{fieldLabel(change.field)}:</span>{' '}
      <span className="text-faint line-through decoration-faint/60">
        {shown(change.field, change.before)}
      </span>
      <span aria-hidden> → </span>
      <span className="sr-only"> becomes </span>
      <span className="text-ink">{shown(change.field, change.after)}</span>
    </Line>
  );
}

function Group({
  kind,
  title,
  children,
}: {
  kind: ChangeKind | null;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1">
      <h4 className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.12em] text-faint uppercase">
        {kind && (
          <span aria-hidden className={`font-mono ${MARK[kind].className}`}>
            {MARK[kind].symbol}
          </span>
        )}
        {title}
      </h4>
      <ul className="flex flex-col gap-1">{children}</ul>
    </section>
  );
}

function Dot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="mt-0.5 inline-block size-2 shrink-0 self-center rounded-full"
      style={{ background: color }}
    />
  );
}

/** Everything that changes within one member, as +/−/~ lines. */
function MemberChangeLines({ change }: { change: MemberChange }) {
  return (
    <ul className="mt-1 flex flex-col gap-0.5 border-l border-line pl-2.5">
      {change.fields.map((field) => (
        <FieldLine key={`f:${field.field}`} change={field} />
      ))}
      {change.lanesAdded.map((lane) => (
        <Line key={`la:${lane.tag}`} kind="added">
          Lane {lane.label}
        </Line>
      ))}
      {change.lanesRemoved.map((lane) => (
        <Line key={`lr:${lane.tag}`} kind="removed">
          Lane {lane.label}
        </Line>
      ))}
      {change.lanesChanged.flatMap((lane) =>
        lane.fields.map((field) => (
          <FieldLine
            key={`lc:${lane.tag}:${field.field}`}
            change={field}
            prefix={`Lane ${lane.label}`}
          />
        )),
      )}
      {change.subAgentsAdded.map((sub) => (
        <Line key={`sa:${sub.id}`} kind="added">
          Sub-agent {sub.name}
        </Line>
      ))}
      {change.subAgentsRemoved.map((sub) => (
        <Line key={`sr:${sub.id}`} kind="removed">
          Sub-agent {sub.name}
        </Line>
      ))}
      {change.subAgentsChanged.flatMap((sub) =>
        sub.fields.map((field) => (
          <FieldLine
            key={`sc:${sub.id}:${field.field}`}
            change={field}
            prefix={`Sub-agent ${sub.name}`}
          />
        )),
      )}
      {change.deferralsAdded.map((d) => (
        <Line key={`da:${d.topic}:${d.deferTo}`} kind="added">
          Defers “{d.topic}” to {d.deferToName}
        </Line>
      ))}
      {change.deferralsRemoved.map((d) => (
        <Line key={`dr:${d.topic}:${d.deferTo}`} kind="removed">
          Defers “{d.topic}” to {d.deferToName}
        </Line>
      ))}
      {change.watchesAdded.map((w) => (
        <Line key={`wa:${w.tag}`} kind="added">
          Watches {w.label ?? w.tag}
        </Line>
      ))}
      {change.watchesRemoved.map((w) => (
        <Line key={`wr:${w.tag}`} kind="removed">
          Watches {w.label ?? w.tag}
        </Line>
      ))}
    </ul>
  );
}

export interface CouncilDiffViewProps {
  diff: CouncilDiff;
  /** The council after the change, to show what an added member brings. */
  after?: CouncilConfig | null;
}

/** A council edit as grouped +/−/~ lines: council fields, then members added, removed, changed. */
export function CouncilDiffView({ diff, after = null }: CouncilDiffViewProps) {
  const agents = new Map(after?.agents.map((a) => [a.id, a]));
  const empty =
    diff.fields.length === 0 &&
    diff.membersAdded.length === 0 &&
    diff.membersRemoved.length === 0 &&
    diff.membersChanged.length === 0;

  if (empty) {
    return (
      <p data-testid="council-diff" className="text-xs text-muted">
        No changes.
      </p>
    );
  }

  return (
    <div data-testid="council-diff" className="flex flex-col gap-2.5 text-xs text-ink">
      {diff.fields.length > 0 && (
        <Group kind="changed" title="Council">
          {diff.fields.map((field) => (
            <FieldLine key={field.field} change={field} />
          ))}
        </Group>
      )}
      {diff.membersAdded.length > 0 && (
        <Group kind="added" title="Added members">
          {diff.membersAdded.map((member) => {
            const agent = agents.get(member.id);
            return (
              <Line key={member.id} kind="added">
                <span className="inline-flex items-baseline gap-1.5">
                  <Dot color={member.color} />
                  <span className="font-medium">{member.name}</span>
                  <span className="text-muted">{member.roleTitle}</span>
                </span>
                {agent && agent.subAgents.length > 0 && (
                  <span className="block text-faint">
                    Sub-agents: {agent.subAgents.map((s) => s.name).join(', ')}
                  </span>
                )}
              </Line>
            );
          })}
        </Group>
      )}
      {diff.membersRemoved.length > 0 && (
        <Group kind="removed" title="Removed members">
          {diff.membersRemoved.map((member) => (
            <Line key={member.id} kind="removed">
              <span className="inline-flex items-baseline gap-1.5">
                <Dot color={member.color} />
                <span className="font-medium">{member.name}</span>
                <span className="text-muted">{member.roleTitle}</span>
              </span>
            </Line>
          ))}
        </Group>
      )}
      {diff.membersChanged.length > 0 && (
        <Group kind="changed" title="Changed members">
          {diff.membersChanged.map((change) => (
            <li key={change.id} data-change="changed">
              <span className="font-medium">{change.name}</span>
              <MemberChangeLines change={change} />
            </li>
          ))}
        </Group>
      )}
    </div>
  );
}
