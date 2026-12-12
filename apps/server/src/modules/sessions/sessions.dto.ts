import {
  AgentIdSchema,
  CouncilIdSchema,
  MAX_SPEED,
  MIN_SPEED,
  SESSION_MODES,
} from '@aether/shared';
import { z } from 'zod';

/** Seeds are stored as Postgres `integer`. */
export const MAX_SEED = 2_147_483_647;

export const CreateSessionBody = z.strictObject({
  councilId: CouncilIdSchema,
  mode: z.enum(SESSION_MODES),
  prompt: z.string().trim().min(1, 'The prompt is empty').max(4000),
  seed: z.int().min(0).max(MAX_SEED).optional(),
  pacing: z
    .strictObject({
      speed: z.number().min(MIN_SPEED).max(MAX_SPEED).optional(),
      paused: z.boolean().optional(),
    })
    .optional(),
});
export type CreateSessionBody = z.infer<typeof CreateSessionBody>;

export const SpotlightBody = z.strictObject({ agentId: AgentIdSchema.nullable() });
export const MessageBody = z.strictObject({ text: z.string().max(4000) });
export const AgentBody = z.strictObject({ agentId: AgentIdSchema });

export const PacingBody = z
  .strictObject({
    speed: z.number().min(MIN_SPEED).max(MAX_SPEED).optional(),
    paused: z.boolean().optional(),
    /** Advance one beat while paused. */
    step: z.literal(true).optional(),
  })
  .refine((b) => b.speed !== undefined || b.paused !== undefined || b.step !== undefined, {
    message: 'Provide speed, paused or step',
  });
export type PacingBody = z.infer<typeof PacingBody>;

/** `Last-Event-ID` header or `?after=` query: the last seq the client already has. */
export const AfterSeq = z
  .string()
  .regex(/^\d+$/, 'Must be a non-negative integer')
  .transform(Number)
  .optional();
