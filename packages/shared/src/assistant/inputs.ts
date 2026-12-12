import { z } from 'zod';
import {
  AVATAR_SHAPES,
  HexColorSchema,
  MAX_AGENTS,
  MAX_SUB_AGENTS,
  MIN_AGENTS,
  MIN_SUB_AGENTS,
  SUB_AGENT_KINDS,
  requiredText,
} from '../schema/council.js';
import { AgentIdSchema, CouncilIdSchema } from '../schema/ids.js';

/**
 * Lenient authoring inputs for the assistant. They describe a member the way a person
 * would ("a Legal member with a Contracts lane and two sub-agents") and leave ids, tags,
 * colours, silhouettes and signals to the deterministic generators in `defaults.ts`.
 * Objects stay strict so a misspelt key is reported back instead of silently dropped.
 */

/** A reference to a member (id or name), a lane (tag or label) or a sub-agent (id or name). */
export const ReferenceSchema = z.string().trim().min(1, 'A reference cannot be empty').max(120);

export const NewLaneInputSchema = z.strictObject({
  label: requiredText('Lane label', 80),
  /** Keywords that put a claim in this lane. Derived from the label when omitted. */
  signals: z.array(z.string().max(40)).max(24).optional(),
});

export const NewSubAgentInputSchema = z.strictObject({
  name: requiredText('Sub-agent name', 60),
  task: requiredText('Sub-agent task', 240),
  /** Inferred from the name and task when omitted. */
  kind: z.enum(SUB_AGENT_KINDS).optional(),
  /** Lanes of the parent member, by tag or label. Defaults to all of them. */
  lanes: z.array(ReferenceSchema).min(1, 'List at least one lane, or omit lanes').optional(),
});

export const NewDeferralInputSchema = z.strictObject({
  topic: requiredText('Out-of-scope topic', 120),
  /** The member that owns the topic, by id or name. */
  to: ReferenceSchema,
});

export const NewMemberInputSchema = z.strictObject({
  /** Generated from the name when omitted. */
  id: AgentIdSchema.optional(),
  name: requiredText('Agent name', 60),
  roleTitle: requiredText('Role title', 80),
  scopeSummary: requiredText('Scope summary', 280),
  color: HexColorSchema.optional(),
  shape: z.enum(AVATAR_SHAPES).optional(),
  lanes: z.array(NewLaneInputSchema).min(1, 'A member needs at least one lane'),
  subAgents: z
    .array(NewSubAgentInputSchema)
    .min(MIN_SUB_AGENTS, `A member needs at least ${MIN_SUB_AGENTS} sub-agents`)
    .max(MAX_SUB_AGENTS, `A member can have at most ${MAX_SUB_AGENTS} sub-agents`),
  deferrals: z.array(NewDeferralInputSchema).optional(),
  /** Other members' lanes, by tag or label. */
  watches: z.array(ReferenceSchema).optional(),
});

export const NewCouncilInputSchema = z.strictObject({
  name: requiredText('Council name', 80),
  /** Generated from the roster when omitted. */
  description: requiredText('Council description', 400).optional(),
  /** Generated from the name when omitted. */
  id: CouncilIdSchema.optional(),
  members: z
    .array(NewMemberInputSchema)
    .min(MIN_AGENTS, `A council needs at least ${MIN_AGENTS} members`)
    .max(MAX_AGENTS, `A council can have at most ${MAX_AGENTS} members`),
});

export type NewLaneInput = z.infer<typeof NewLaneInputSchema>;
export type NewSubAgentInput = z.infer<typeof NewSubAgentInputSchema>;
export type NewDeferralInput = z.infer<typeof NewDeferralInputSchema>;
export type NewMemberInput = z.infer<typeof NewMemberInputSchema>;
export type NewCouncilInput = z.infer<typeof NewCouncilInputSchema>;
