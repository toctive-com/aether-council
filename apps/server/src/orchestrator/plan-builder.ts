import type {
  AgentId,
  CouncilIndex,
  ExecutionPlan,
  PlanIssue,
  PlanLane,
  PlanStep,
  StepId,
} from '@aether/shared';

/**
 * Deterministic plan stitching (PLAN §2.7). No LLM: lanes stay owner-pure, and every
 * structural problem is reported as an issue instead of being silently "fixed".
 *
 * - Steps whose tag is outside their owner's scope are excluded (`out_of_scope`).
 * - Dependencies on unknown steps are reported (`dangling_dependency`) and ignored for ordering.
 * - Strongly connected components (and self-dependencies) are reported (`cycle`) and
 *   excluded from `order` and `criticalPath`.
 * - `order` is a stable topological order (council order, then lane order, breaks ties).
 * - `criticalPath` is the longest dependency chain by step count; earliest chain wins ties.
 */
export function buildExecutionPlan(
  index: CouncilIndex,
  goal: string,
  steps: readonly PlanStep[],
): ExecutionPlan {
  const issues: PlanIssue[] = [];

  const valid: PlanStep[] = [];
  const outOfScope: StepId[] = [];
  for (const step of steps) {
    if (index.tagOwner(step.scopeTag) === step.ownerAgentId) valid.push(step);
    else outOfScope.push(step.id);
  }
  if (outOfScope.length > 0) {
    issues.push({
      kind: 'out_of_scope',
      stepIds: outOfScope,
      message: `Excluded ${outOfScope.length} step(s) whose tag is outside the owner's scope`,
    });
  }

  const byId = new Map(valid.map((s) => [s.id, s]));
  const rank = new Map<StepId, number>();
  const agentRank = new Map<AgentId, number>(index.agentIds.map((id, i) => [id, i]));
  [...valid]
    .map((s, i) => ({ s, i }))
    .sort(
      (a, b) =>
        (agentRank.get(a.s.ownerAgentId) ?? 0) - (agentRank.get(b.s.ownerAgentId) ?? 0) ||
        a.i - b.i,
    )
    .forEach(({ s }, r) => rank.set(s.id, r));

  const edges = new Map<StepId, StepId[]>();
  for (const step of valid) {
    const known: StepId[] = [];
    const dangling: StepId[] = [];
    for (const dep of new Set(step.dependsOn)) (byId.has(dep) ? known : dangling).push(dep);
    edges.set(step.id, known);
    if (dangling.length > 0) {
      issues.push({
        kind: 'dangling_dependency',
        stepIds: [step.id],
        message: `"${step.id}" depends on unknown step(s): ${dangling.join(', ')}`,
      });
    }
  }

  const cyclic = new Set<StepId>();
  for (const component of stronglyConnected([...byId.keys()], edges)) {
    const first = component[0]!;
    const selfLoop = component.length === 1 && edges.get(first)!.includes(first);
    if (component.length > 1 || selfLoop) {
      const ordered = component.sort((a, b) => rank.get(a)! - rank.get(b)!);
      ordered.forEach((id) => cyclic.add(id));
      issues.push({
        kind: 'cycle',
        stepIds: ordered,
        message: `Circular dependency between: ${ordered.join(' → ')}`,
      });
    }
  }

  const order = topologicalOrder(
    valid.filter((s) => !cyclic.has(s.id)).map((s) => s.id),
    (id) => edges.get(id)!.filter((d) => !cyclic.has(d)),
    (id) => rank.get(id)!,
  );
  const criticalPath = longestChain(order, (id) => edges.get(id)!.filter((d) => !cyclic.has(d)));

  const lanes: PlanLane[] = index.agentIds
    .map((ownerAgentId) => ({
      ownerAgentId,
      steps: valid.filter((s) => s.ownerAgentId === ownerAgentId),
    }))
    .filter((lane) => lane.steps.length > 0);

  return { goal, lanes, order, criticalPath, issues };
}

/** Tarjan's algorithm (iterative-safe for plan sizes); returns components. */
function stronglyConnected(nodes: readonly StepId[], edges: Map<StepId, StepId[]>): StepId[][] {
  let counter = 0;
  const indexOf = new Map<StepId, number>();
  const low = new Map<StepId, number>();
  const stack: StepId[] = [];
  const onStack = new Set<StepId>();
  const out: StepId[][] = [];

  const visit = (v: StepId) => {
    indexOf.set(v, counter);
    low.set(v, counter);
    counter += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of edges.get(v) ?? []) {
      if (!indexOf.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, indexOf.get(w)!));
      }
    }
    if (low.get(v) === indexOf.get(v)) {
      const component: StepId[] = [];
      let w: StepId;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      out.push(component);
    }
  };
  for (const v of nodes) if (!indexOf.has(v)) visit(v);
  return out;
}

/** Kahn's algorithm; among ready steps the lowest rank goes first. `deps(id)` = prerequisites. */
function topologicalOrder(
  nodes: readonly StepId[],
  deps: (id: StepId) => readonly StepId[],
  rank: (id: StepId) => number,
): StepId[] {
  const remaining = new Map(nodes.map((id) => [id, deps(id).length]));
  const dependents = new Map<StepId, StepId[]>(nodes.map((id) => [id, []]));
  for (const id of nodes) for (const d of deps(id)) dependents.get(d)?.push(id);

  const ready = nodes.filter((id) => remaining.get(id) === 0);
  const order: StepId[] = [];
  while (ready.length > 0) {
    ready.sort((a, b) => rank(a) - rank(b));
    const id = ready.shift()!;
    order.push(id);
    for (const next of dependents.get(id)!) {
      const left = remaining.get(next)! - 1;
      remaining.set(next, left);
      if (left === 0) ready.push(next);
    }
  }
  return order;
}

/** Longest prerequisite chain through a topologically ordered DAG. */
function longestChain(order: readonly StepId[], deps: (id: StepId) => readonly StepId[]): StepId[] {
  const length = new Map<StepId, number>();
  const prev = new Map<StepId, StepId | null>();
  for (const id of order) {
    let best: StepId | null = null;
    for (const d of deps(id)) {
      if (best === null || length.get(d)! > length.get(best)!) best = d;
    }
    length.set(id, best === null ? 1 : length.get(best)! + 1);
    prev.set(id, best);
  }
  let end: StepId | null = null;
  for (const id of order) if (end === null || length.get(id)! > length.get(end)!) end = id;
  const chain: StepId[] = [];
  for (let cur = end; cur !== null; cur = prev.get(cur) ?? null) chain.unshift(cur);
  return chain;
}
