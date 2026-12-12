import type { ExecutionPlan, PlanStep } from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { layoutPlan } from './plan-layout';

const step = (id: string, owner: string, dependsOn: string[] = []): PlanStep => ({
  id,
  ownerAgentId: owner,
  title: id,
  scopeTag: `${owner}.x`,
  acceptanceCriteria: ['done'],
  dependsOn,
  citationsToSubAgents: [],
});

const plan = (
  lanes: PlanStep[][],
  order: string[],
  criticalPath: string[] = [],
): ExecutionPlan => ({
  goal: 'Ship',
  lanes: lanes.map((steps) => ({ ownerAgentId: steps[0]!.ownerAgentId, steps })),
  order,
  criticalPath,
  issues: [],
});

describe('layoutPlan', () => {
  it('puts each step one column right of its deepest dependency, across lanes', () => {
    const layout = layoutPlan(
      plan(
        [
          [step('a1', 'arch'), step('a2', 'arch', ['p1'])],
          [step('p1', 'prod', ['a1']), step('p2', 'prod')],
        ],
        ['a1', 'p2', 'p1', 'a2'],
        ['a1', 'p1', 'a2'],
      ),
    );
    const col = Object.fromEntries(layout.nodes.map((n) => [n.step.id, n.col]));
    expect(col).toEqual({ a1: 0, a2: 2, p1: 1, p2: 0 });
    expect(layout.cols).toBe(3);
    for (const e of layout.edges) expect(col[e.to]!).toBeGreaterThan(col[e.from]!);

    expect(layout.edges.find((e) => e.from === 'a1')).toMatchObject({
      to: 'p1',
      critical: true,
      crossLane: true,
    });
    expect(
      layout.nodes
        .filter((n) => n.critical)
        .map((n) => n.step.id)
        .sort(),
    ).toEqual(['a1', 'a2', 'p1']);
  });

  it('gives each owner its own band and stacks steps that share a column', () => {
    const layout = layoutPlan(
      plan([[step('a1', 'arch'), step('a2', 'arch')], [step('p1', 'prod')]], ['a1', 'a2', 'p1']),
    );
    expect(layout.lanes).toEqual([
      { ownerAgentId: 'arch', rowStart: 0, rowSpan: 2 },
      { ownerAgentId: 'prod', rowStart: 2, rowSpan: 1 },
    ]);
    expect(layout.rows).toBe(3);
    const rows = layout.nodes.map((n) => [n.step.id, n.row]);
    expect(rows).toEqual([
      ['a1', 0],
      ['a2', 1],
      ['p1', 2],
    ]);
  });

  it('parks cycle members in a trailing column and skips dangling dependencies', () => {
    const layout = layoutPlan(
      plan(
        [[step('a1', 'arch'), step('c1', 'arch', ['c2']), step('c2', 'arch', ['c1', 'ghost'])]],
        ['a1'],
      ),
    );
    const cyc = layout.nodes.filter((n) => n.inCycle);
    expect(cyc.map((n) => n.step.id)).toEqual(['c1', 'c2']);
    expect(cyc.every((n) => n.col === 1)).toBe(true);
    expect(layout.cols).toBe(2);
    expect(layout.edges.some((e) => e.from === 'ghost')).toBe(false);
  });

  it('handles an empty plan', () => {
    expect(layoutPlan(plan([], []))).toEqual({ nodes: [], edges: [], lanes: [], cols: 0, rows: 0 });
  });
});
