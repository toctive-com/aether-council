import type { CouncilIndex, ExecutionPlan, StepId } from '@aether/shared';
import { useMemo, useState } from 'react';
import { layoutPlan, type PlanNode } from './plan-layout';

const NODE_W = 208;
const NODE_H = 72;
const COL_GAP = 56;
const ROW_GAP = 14;
const LABEL_W = 132;
const PAD = 12;

const nodeX = (col: number) => LABEL_W + PAD + col * (NODE_W + COL_GAP);
const nodeY = (row: number) => PAD + row * (NODE_H + ROW_GAP);

export interface PlanViewProps {
  plan: ExecutionPlan;
  index: CouncilIndex;
  className?: string;
}

/**
 * The stitched goal plan: one swimlane per owner, steps ordered left to right by dependency
 * depth, cross-lane edges drawn between them and the critical path highlighted.
 */
export function PlanView({ plan, index, className = '' }: PlanViewProps) {
  const layout = useMemo(() => layoutPlan(plan), [plan]);
  const [selectedId, setSelectedId] = useState<StepId | null>(null);
  const byId = useMemo(() => new Map(layout.nodes.map((n) => [n.step.id, n])), [layout]);
  const selected = selectedId ? byId.get(selectedId) : undefined;

  const width = nodeX(layout.cols) - COL_GAP + PAD;
  const height = nodeY(layout.rows) - ROW_GAP + PAD;
  const total = layout.nodes.length;

  return (
    <section
      aria-label="Execution plan"
      data-testid="plan-view"
      className={`panel flex flex-col gap-3 p-3 sm:p-4 ${className}`}
    >
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-display text-sm font-semibold text-ink">Execution plan</h2>
        <p className="text-xs text-muted">
          {total} steps across {layout.lanes.length} lanes · critical path{' '}
          <span className="text-status-speaking">{plan.criticalPath.length} steps</span>
        </p>
      </header>

      {plan.issues.length > 0 && (
        <ul aria-label="Plan issues" className="flex flex-col gap-1">
          {plan.issues.map((issue) => (
            <li
              key={`${issue.kind}:${issue.stepIds.join(',')}`}
              data-testid="plan-issue"
              className="rounded-md border border-status-flagged/40 px-2.5 py-1.5 text-xs text-status-flagged"
            >
              {issue.message}
            </li>
          ))}
        </ul>
      )}

      {total === 0 ? (
        <p className="text-sm text-muted">No steps were contributed.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-hall/60">
          <div className="relative" style={{ width, height }}>
            {layout.lanes.map((lane, i) => {
              const agent = index.agent(lane.ownerAgentId);
              const top = nodeY(lane.rowStart) - ROW_GAP / 2;
              const bandHeight = lane.rowSpan * (NODE_H + ROW_GAP);
              return (
                <div
                  key={lane.ownerAgentId}
                  data-testid="plan-lane"
                  data-owner={lane.ownerAgentId}
                  className={`absolute inset-x-0 border-line ${i > 0 ? 'border-t' : ''} ${i % 2 ? 'bg-panel-solid/40' : ''}`}
                  style={{ top: Math.max(0, top), height: bandHeight }}
                >
                  <div
                    className="sticky left-0 flex h-full items-center gap-2 bg-panel-solid/90 px-3 text-xs font-medium text-ink"
                    style={{
                      width: LABEL_W,
                      borderRight: `2px solid ${agent?.color ?? 'transparent'}`,
                    }}
                  >
                    <span className="line-clamp-3">{agent?.name ?? lane.ownerAgentId}</span>
                  </div>
                </div>
              );
            })}

            <svg
              aria-hidden
              className="pointer-events-none absolute inset-0"
              width={width}
              height={height}
            >
              <defs>
                <marker
                  id="plan-arrow"
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M0,0 L8,4 L0,8 z" fill="var(--color-line-strong)" />
                </marker>
                <marker
                  id="plan-arrow-critical"
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M0,0 L8,4 L0,8 z" fill="var(--color-status-speaking)" />
                </marker>
              </defs>
              {layout.edges.map((edge) => {
                const a = byId.get(edge.from);
                const b = byId.get(edge.to);
                if (!a || !b) return null;
                const x1 = nodeX(a.col) + NODE_W;
                const y1 = nodeY(a.row) + NODE_H / 2;
                const x2 = nodeX(b.col);
                const y2 = nodeY(b.row) + NODE_H / 2;
                // Back-edges (cycle column feeding earlier work) bow out to stay readable.
                const bend = Math.max(36, Math.abs(x2 - x1) / 2);
                const highlighted = selectedId === edge.from || selectedId === edge.to;
                return (
                  <path
                    key={`${edge.from}>${edge.to}`}
                    data-testid="plan-edge"
                    data-critical={edge.critical || undefined}
                    d={`M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`}
                    fill="none"
                    stroke={
                      edge.critical ? 'var(--color-status-speaking)' : 'var(--color-line-strong)'
                    }
                    strokeWidth={edge.critical || highlighted ? 2 : 1.25}
                    strokeDasharray={edge.crossLane ? undefined : '4 3'}
                    opacity={selectedId && !highlighted ? 0.35 : 1}
                    markerEnd={`url(#${edge.critical ? 'plan-arrow-critical' : 'plan-arrow'})`}
                  />
                );
              })}
            </svg>

            {layout.nodes.map((node) => (
              <StepNode
                key={node.step.id}
                node={node}
                color={index.agent(node.step.ownerAgentId)?.color}
                selected={node.step.id === selectedId}
                onSelect={() => setSelectedId((id) => (id === node.step.id ? null : node.step.id))}
              />
            ))}
          </div>
        </div>
      )}

      {selected && <StepDetail node={selected} index={index} byId={byId} />}
      <p className="text-xs text-faint">
        Solid arrows cross lanes, dashed arrows stay inside one; gold marks the critical path.
      </p>
    </section>
  );
}

function StepNode({
  node,
  color,
  selected,
  onSelect,
}: {
  node: PlanNode;
  color: string | undefined;
  selected: boolean;
  onSelect: () => void;
}) {
  const { step } = node;
  return (
    <button
      type="button"
      data-testid="plan-step"
      data-step-id={step.id}
      data-critical={node.critical || undefined}
      aria-pressed={selected}
      onClick={onSelect}
      title={step.title}
      className={`absolute flex flex-col gap-1 rounded-lg border bg-panel-raised px-2.5 py-2 text-left transition-colors ${
        selected
          ? 'border-accent-strong'
          : node.inCycle
            ? 'border-status-flagged/70'
            : node.critical
              ? 'border-status-speaking/70'
              : 'border-line hover:border-line-strong'
      }`}
      style={{
        left: nodeX(node.col),
        top: nodeY(node.row),
        width: NODE_W,
        height: NODE_H,
        boxShadow: `inset 3px 0 0 ${color ?? 'transparent'}`,
      }}
    >
      <span className="line-clamp-2 text-xs font-medium text-ink">{step.title}</span>
      <span className="mt-auto flex items-center gap-2 text-[11px] text-faint">
        <span className="truncate">{step.scopeTag}</span>
        {node.inCycle && <span className="text-status-flagged">cycle</span>}
      </span>
    </button>
  );
}

function StepDetail({
  node,
  index,
  byId,
}: {
  node: PlanNode;
  index: CouncilIndex;
  byId: Map<StepId, PlanNode>;
}) {
  const { step } = node;
  const owner = index.agent(step.ownerAgentId);
  const dependents = [...byId.values()].filter((n) => n.step.dependsOn.includes(step.id));
  const subName = (id: string) => owner?.subAgents.find((s) => s.id === id)?.name ?? id;
  return (
    <div data-testid="plan-step-detail" className="rounded-lg border border-line p-3 text-sm">
      <p className="font-medium text-ink">{step.title}</p>
      <p className="text-xs text-muted">
        {owner?.name ?? step.ownerAgentId} · {step.scopeTag}
        {node.critical && <span className="text-status-speaking"> · on the critical path</span>}
      </p>
      <h3 className="mt-2 text-xs font-semibold tracking-[0.12em] text-faint uppercase">
        Acceptance criteria
      </h3>
      <ul className="mt-1 list-disc pl-5 text-xs text-ink">
        {step.acceptanceCriteria.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-faint">Depends on</dt>
        <dd className="text-muted">
          {step.dependsOn.length === 0
            ? 'Nothing'
            : step.dependsOn.map((d) => byId.get(d)?.step.title ?? `${d} (missing)`).join(' · ')}
        </dd>
        <dt className="text-faint">Unblocks</dt>
        <dd className="text-muted">
          {dependents.length === 0 ? 'Nothing' : dependents.map((n) => n.step.title).join(' · ')}
        </dd>
        {step.citationsToSubAgents.length > 0 && (
          <>
            <dt className="text-faint">Sources</dt>
            <dd className="text-muted">{step.citationsToSubAgents.map(subName).join(', ')}</dd>
          </>
        )}
      </dl>
    </div>
  );
}
