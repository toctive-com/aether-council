import { z } from 'zod';
import {
  AgentIdSchema,
  MessageIdSchema,
  ScopeTagSchema,
  StepIdSchema,
  SubAgentIdSchema,
} from './ids.js';

/** One step of an agent's own lane in a goal plan. */
export const PlanStepSchema = z.strictObject({
  id: StepIdSchema,
  ownerAgentId: AgentIdSchema,
  title: z.string().trim().min(1).max(160),
  /** Must be one of the owner's in-scope tags (enforced by the governance layer). */
  scopeTag: ScopeTagSchema,
  acceptanceCriteria: z.array(z.string().trim().min(1).max(240)).min(1),
  /** May reference steps in other lanes; only the owner of this step adds these edges. */
  dependsOn: z.array(StepIdSchema),
  citationsToSubAgents: z.array(SubAgentIdSchema),
});

export const PLAN_ISSUE_KINDS = ['cycle', 'dangling_dependency', 'out_of_scope'] as const;

export const PlanIssueSchema = z.strictObject({
  kind: z.enum(PLAN_ISSUE_KINDS),
  stepIds: z.array(StepIdSchema).min(1),
  message: z.string().min(1),
});

export const PlanLaneSchema = z.strictObject({
  ownerAgentId: AgentIdSchema,
  steps: z.array(PlanStepSchema),
});

/** The stitched cross-domain plan. Lanes never mix owners; edges connect lanes. */
export const ExecutionPlanSchema = z.strictObject({
  goal: z.string().min(1),
  lanes: z.array(PlanLaneSchema),
  /** Topological order of every step that is not part of a cycle. */
  order: z.array(StepIdSchema),
  /** Longest dependency chain (by step count) through the acyclic part of the plan. */
  criticalPath: z.array(StepIdSchema),
  issues: z.array(PlanIssueSchema),
});

/** A sentence in a summary; it must cite the transcript messages it restates. */
export const CitedPointSchema = z.strictObject({
  text: z.string().trim().min(1).max(400),
  messageIds: z.array(MessageIdSchema).min(1, 'Every summary point must cite at least one message'),
});

export const CouncilSummarySchema = z.strictObject({
  /** Per-agent positions, each restricted to that agent's own messages. */
  sections: z.array(
    z.strictObject({
      ownerAgentId: AgentIdSchema,
      points: z.array(CitedPointSchema),
    }),
  ),
  /** Chair overview: restates cited messages only, adds no new claims. */
  chair: z.array(CitedPointSchema),
});

export type PlanStep = z.infer<typeof PlanStepSchema>;
export type PlanIssue = z.infer<typeof PlanIssueSchema>;
export type PlanLane = z.infer<typeof PlanLaneSchema>;
export type ExecutionPlan = z.infer<typeof ExecutionPlanSchema>;
export type CitedPoint = z.infer<typeof CitedPointSchema>;
export type CouncilSummary = z.infer<typeof CouncilSummarySchema>;
