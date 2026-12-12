import type { AgentId, ExecutionPlan, PlanStep, StepId } from '@aether/shared';

export interface PlanNode {
  step: PlanStep;
  /** Dependency depth: 0 for steps with no (resolvable) dependencies. */
  col: number;
  /** Global row across all lanes. */
  row: number;
  critical: boolean;
  /** Part of a dependency cycle; drawn in a trailing column. */
  inCycle: boolean;
}

export interface PlanEdge {
  from: StepId;
  to: StepId;
  /** Both ends are consecutive steps of the critical path. */
  critical: boolean;
  /** Connects two owners' lanes. */
  crossLane: boolean;
}

export interface PlanLaneBand {
  ownerAgentId: AgentId;
  rowStart: number;
  rowSpan: number;
}

export interface PlanLayout {
  nodes: PlanNode[];
  edges: PlanEdge[];
  lanes: PlanLaneBand[];
  cols: number;
  rows: number;
}

/**
 * Lays a stitched plan out as swimlanes (one band of rows per owner) by dependency depth
 * (columns), so every edge points rightward. Steps the plan builder left out of the
 * topological order (cycles) go in one trailing column; dangling dependencies are skipped.
 */
export function layoutPlan(plan: ExecutionPlan): PlanLayout {
  const steps = new Map<StepId, PlanStep>();
  for (const lane of plan.lanes) for (const step of lane.steps) steps.set(step.id, step);

  const ordered = new Set(plan.order);
  const depth = new Map<StepId, number>();
  for (const id of plan.order) {
    const step = steps.get(id);
    if (!step) continue;
    const parents = step.dependsOn.filter((d) => depth.has(d));
    depth.set(id, parents.length === 0 ? 0 : Math.max(...parents.map((d) => depth.get(d)!)) + 1);
  }
  const acyclicCols = depth.size === 0 ? 0 : Math.max(...depth.values()) + 1;
  const hasCycle = [...steps.keys()].some((id) => !ordered.has(id));
  const cycleCol = acyclicCols;

  const criticalPairs = new Set<string>();
  plan.criticalPath.forEach((id, i) => {
    const next = plan.criticalPath[i + 1];
    if (next) criticalPairs.add(`${id}>${next}`);
  });
  const critical = new Set(plan.criticalPath);

  const nodes: PlanNode[] = [];
  const lanes: PlanLaneBand[] = [];
  let row = 0;
  for (const lane of plan.lanes) {
    if (lane.steps.length === 0) continue;
    // Stack steps that share a column inside the lane.
    const used = new Map<number, number>();
    const placed = lane.steps.map((step) => {
      const inCycle = !ordered.has(step.id);
      const col = inCycle ? cycleCol : depth.get(step.id)!;
      const slot = used.get(col) ?? 0;
      used.set(col, slot + 1);
      return { step, col, slot, inCycle };
    });
    const span = Math.max(...used.values());
    for (const p of placed) {
      nodes.push({
        step: p.step,
        col: p.col,
        row: row + p.slot,
        critical: critical.has(p.step.id),
        inCycle: p.inCycle,
      });
    }
    lanes.push({ ownerAgentId: lane.ownerAgentId, rowStart: row, rowSpan: span });
    row += span;
  }

  const edges: PlanEdge[] = [];
  for (const step of steps.values()) {
    for (const dep of step.dependsOn) {
      const from = steps.get(dep);
      if (!from) continue;
      edges.push({
        from: dep,
        to: step.id,
        critical: criticalPairs.has(`${dep}>${step.id}`),
        crossLane: from.ownerAgentId !== step.ownerAgentId,
      });
    }
  }

  return { nodes, edges, lanes, cols: acyclicCols + (hasCycle ? 1 : 0), rows: row };
}
