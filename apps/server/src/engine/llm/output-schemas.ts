import { HEAD_ACTIONS, HEAD_REPLY_KINDS, SEVERITIES } from '@aether/shared';
import { z } from 'zod';
import { jsonSchemaFor } from './json.js';

/*
 * What models must return. Shapes follow the strict structured-output subset every provider
 * accepts: strict objects, every property required, nullable instead of optional, and no
 * length constraints (lengths are clamped after parsing). Content is validated again by
 * the scope guardrail, so these only guarantee shape.
 */

export const FindingOutput = z.strictObject({
  findingSummary: z.string(),
  severity: z.enum(SEVERITIES),
});

/** A sub-agent that searched the web also names the pages its finding rests on. */
export const SearchedFindingOutput = z.strictObject({
  findingSummary: z.string(),
  severity: z.enum(SEVERITIES),
  sourceUrls: z.array(z.string()),
});

export const DraftOutput = z.strictObject({
  claims: z.array(
    z.strictObject({
      text: z.string(),
      scopeTag: z.string(),
      citationsToSubAgents: z.array(z.string()),
      /** Source ids (src-N) or URLs of pages the member found. */
      citationsToSources: z.array(z.string()),
    }),
  ),
  deferrals: z.array(z.strictObject({ topic: z.string(), toAgentId: z.string().nullable() })),
});

export const PlanStepsOutput = z.strictObject({
  steps: z.array(
    z.strictObject({
      title: z.string(),
      scopeTag: z.string(),
      acceptanceCriteria: z.array(z.string()),
      citationsToSubAgents: z.array(z.string()),
    }),
  ),
});

export const LinksOutput = z.strictObject({
  links: z.array(z.strictObject({ stepId: z.string(), dependsOn: z.array(z.string()) })),
});

export const PingReviewOutput = z.strictObject({
  decisions: z.array(
    z.strictObject({ councilAgentId: z.string(), raise: z.boolean(), reasonInScope: z.string() }),
  ),
});

/** One step of the Head of Council's turn: reply, or use one tool (see head/llm-head.ts). */
export const HEAD_STEP_ACTIONS = ['reply', 'read_messages', 'ask_members', 'floor'] as const;
export const HeadStepOutput = z.strictObject({
  action: z.enum(HEAD_STEP_ACTIONS),
  text: z.string().nullable(),
  kind: z.enum(HEAD_REPLY_KINDS).nullable(),
  citations: z.array(z.string()),
  agentIds: z.array(z.string()),
  messageIds: z.array(z.string()),
  floorAction: z.enum(HEAD_ACTIONS).nullable(),
});
export type HeadStep = z.infer<typeof HeadStepOutput>;

export interface OutputSpec<S extends z.ZodType> {
  readonly name: string;
  readonly schema: S;
  readonly json: Record<string, unknown>;
}

const spec = <S extends z.ZodType>(name: string, schema: S): OutputSpec<S> => ({
  name,
  schema,
  json: jsonSchemaFor(schema),
});

export const OUTPUTS = {
  finding: spec('subagent_finding', FindingOutput),
  searchedFinding: spec('subagent_finding_searched', SearchedFindingOutput),
  draft: spec('council_turn', DraftOutput),
  planSteps: spec('plan_steps', PlanStepsOutput),
  links: spec('plan_links', LinksOutput),
  pingReview: spec('ping_review', PingReviewOutput),
  headStep: spec('head_step', HeadStepOutput),
} as const;
