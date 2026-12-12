import {
  ExecutionPlanSchema,
  findPresetCouncil,
  indexCouncil,
  type PlanStep,
} from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { buildExecutionPlan } from './plan-builder.js';

const index = indexCouncil(findPresetCouncil('strategy-council')!);

const step = (
  id: string,
  ownerAgentId: string,
  scopeTag: string,
  dependsOn: string[] = [],
): PlanStep => ({
  id,
  ownerAgentId,
  title: id,
  scopeTag,
  acceptanceCriteria: ['done'],
  dependsOn,
  citationsToSubAgents: [],
});

describe('buildExecutionPlan', () => {
  it('groups lanes by owner in council order and orders steps topologically', () => {
    const plan = buildExecutionPlan(index, 'Launch', [
      step('sec-1', 'security', 'sec.controls', ['arch-1']),
      step('exec-1', 'execution', 'exec.milestones', ['sec-1']),
      step('arch-1', 'architecture', 'arch.topology'),
      step('prod-1', 'product', 'prod.priority'),
    ]);
    expect(ExecutionPlanSchema.safeParse(plan).success).toBe(true);
    expect(plan.lanes.map((l) => l.ownerAgentId)).toEqual([
      'architecture',
      'product',
      'execution',
      'security',
    ]);
    expect(plan.order).toEqual(['arch-1', 'prod-1', 'sec-1', 'exec-1']);
    expect(plan.criticalPath).toEqual(['arch-1', 'sec-1', 'exec-1']);
    expect(plan.issues).toEqual([]);
  });

  it('reports cycles and excludes them from order and critical path', () => {
    const plan = buildExecutionPlan(index, 'g', [
      step('a', 'architecture', 'arch.topology', ['b']),
      step('b', 'execution', 'exec.milestones', ['a']),
      step('c', 'product', 'prod.priority', ['c']),
      step('d', 'security', 'sec.access'),
    ]);
    expect(plan.issues).toEqual([
      expect.objectContaining({ kind: 'cycle', stepIds: ['a', 'b'] }),
      expect.objectContaining({ kind: 'cycle', stepIds: ['c'] }),
    ]);
    expect(plan.order).toEqual(['d']);
    expect(plan.criticalPath).toEqual(['d']);
  });

  it('reports dangling dependencies and still orders the step', () => {
    const plan = buildExecutionPlan(index, 'g', [
      step('a', 'architecture', 'arch.topology', ['ghost']),
    ]);
    expect(plan.issues).toEqual([
      {
        kind: 'dangling_dependency',
        stepIds: ['a'],
        message: '"a" depends on unknown step(s): ghost',
      },
    ]);
    expect(plan.order).toEqual(['a']);
  });

  it('excludes steps outside their owner’s scope', () => {
    const plan = buildExecutionPlan(index, 'g', [
      step('a', 'architecture', 'econ.costs'),
      step('b', 'economics', 'econ.costs', ['a']),
    ]);
    expect(plan.issues.map((i) => i.kind)).toEqual(['out_of_scope', 'dangling_dependency']);
    expect(plan.lanes).toEqual([expect.objectContaining({ ownerAgentId: 'economics' })]);
  });

  it('picks the earliest of equally long chains and handles an empty plan', () => {
    const plan = buildExecutionPlan(index, 'g', [
      step('a1', 'architecture', 'arch.topology'),
      step('a2', 'architecture', 'arch.latency', ['a1']),
      step('p1', 'product', 'prod.priority'),
      step('p2', 'product', 'prod.acceptance', ['p1']),
    ]);
    expect(plan.criticalPath).toEqual(['a1', 'a2']);
    expect(buildExecutionPlan(index, 'g', [])).toEqual({
      goal: 'g',
      lanes: [],
      order: [],
      criticalPath: [],
      issues: [],
    });
  });
});
