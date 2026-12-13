import { z } from 'zod';

/** Lowercase slug used for council, agent and sub-agent ids: `security-risk`, `threat-modeler`. */
export const SLUG_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** Domain-qualified scope tag: `<domain>.<item>`, e.g. `sec.access`, `arch.latency`. */
export const SCOPE_TAG_PATTERN = /^[a-z][a-z0-9]*\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const slug = (what: string) =>
  z
    .string()
    .min(2, `${what} must be at least 2 characters`)
    .max(48, `${what} must be at most 48 characters`)
    .regex(SLUG_PATTERN, `${what} must be a lowercase slug like "security-risk"`);

export const CouncilIdSchema = slug('Council id');
export const AgentIdSchema = slug('Agent id');
export const SubAgentIdSchema = slug('Sub-agent id');
export const StepIdSchema = slug('Plan step id');

export const ScopeTagSchema = z
  .string()
  .max(64, 'Scope tag must be at most 64 characters')
  .regex(SCOPE_TAG_PATTERN, 'Scope tag must look like "domain.item", e.g. "sec.access"');

/** Opaque id for a transcript message, assigned by the orchestrator. */
export const MessageIdSchema = z.string().min(1).max(64);
export const SessionIdSchema = z.string().min(1).max(64);
/** A page the session read or found (`src-1`, `src-2`, …), assigned by the orchestrator. */
export const SOURCE_ID_PATTERN = /^src-[1-9][0-9]*$/;
export const SourceIdSchema = z
  .string()
  .max(16)
  .regex(SOURCE_ID_PATTERN, 'Source id must look like "src-3"');

export type CouncilId = z.infer<typeof CouncilIdSchema>;
export type AgentId = z.infer<typeof AgentIdSchema>;
export type SubAgentId = z.infer<typeof SubAgentIdSchema>;
export type StepId = z.infer<typeof StepIdSchema>;
export type ScopeTag = z.infer<typeof ScopeTagSchema>;
export type MessageId = z.infer<typeof MessageIdSchema>;
export type SessionId = z.infer<typeof SessionIdSchema>;
export type SourceId = z.infer<typeof SourceIdSchema>;
