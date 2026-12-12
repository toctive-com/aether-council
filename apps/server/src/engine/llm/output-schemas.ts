import { SEVERITIES } from '@aether/shared';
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

export const DraftOutput = z.strictObject({
  claims: z.array(
    z.strictObject({
      text: z.string(),
      scopeTag: z.string(),
      citationsToSubAgents: z.array(z.string()),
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
  draft: spec('council_turn', DraftOutput),
  planSteps: spec('plan_steps', PlanStepsOutput),
  links: spec('plan_links', LinksOutput),
  pingReview: spec('ping_review', PingReviewOutput),
} as const;
