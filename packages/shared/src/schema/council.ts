import { z } from 'zod';
import {
  AgentIdSchema,
  CouncilIdSchema,
  ScopeTagSchema,
  SubAgentIdSchema,
  type AgentId,
  type ScopeTag,
  type SubAgentId,
} from './ids.js';

export const COUNCIL_SCHEMA_VERSION = 1;
export const MIN_AGENTS = 2;
/** Large councils (tens of members) are supported; the hall seats them in a tiered amphitheater. */
export const MAX_AGENTS = 64;
export const MIN_SUB_AGENTS = 2;
export const MAX_SUB_AGENTS = 4;
/** Ids an agent may not take: `all` addresses the whole council in `@all` mentions. */
export const RESERVED_AGENT_IDS: ReadonlySet<string> = new Set(['all']);

/** Silhouettes the 3D hall can sculpt; each council member should get a distinct one. */
export const AVATAR_SHAPES = [
  'obelisk',
  'orb',
  'prism',
  'helix',
  'crown',
  'shard',
  'ring',
  'lattice',
] as const;
export type AvatarShape = (typeof AVATAR_SHAPES)[number];

export const SUB_AGENT_KINDS = ['check', 'simulation', 'draft', 'estimate'] as const;
export type SubAgentKind = (typeof SUB_AGENT_KINDS)[number];

/** Required, trimmed text with a human-readable length message (shared by every text field). */
export const requiredText = (what: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${what} is required`)
    .max(max, `${what} must be at most ${max} characters`);

export const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Color must be a 6-digit hex value like "#3f4bb8"');

export const VoiceProfileSchema = z.strictObject({
  /** Speech rate multiplier for the Web Speech API (1 = normal). */
  rate: z.number().min(0.5).max(2),
  /** Pitch for the Web Speech API (1 = normal). */
  pitch: z.number().min(0).max(2),
  /** Case-insensitive substring matched against available voice names. */
  voiceHint: z.string().max(60).optional(),
});

/** One thing an agent is allowed to reason about. `signals` drive ping detection and the mock engine. */
export const ScopeItemSchema = z.strictObject({
  tag: ScopeTagSchema,
  label: requiredText('Scope label', 80),
  signals: z
    .array(z.string().trim().toLowerCase().min(2).max(40))
    .min(1, 'Each scope item needs at least one signal keyword')
    .max(24),
});

/** A topic an agent must not analyse, and who it defers to instead. */
export const OutOfScopeRuleSchema = z.strictObject({
  topic: requiredText('Out-of-scope topic', 120),
  deferTo: AgentIdSchema,
});

/**
 * A model id as the provider names it, e.g. OpenRouter's `anthropic/claude-haiku-5.5` or
 * `meta-llama/llama-4-maverick:free`. Checked for shape only; whether the provider serves
 * it is known only when a session calls it.
 */
export const ModelIdSchema = z
  .string()
  .trim()
  .min(1, 'Model id is required')
  .max(128, 'Model id must be at most 128 characters')
  .regex(/^[A-Za-z0-9~][A-Za-z0-9._:~/-]*$/, 'Model id must look like "vendor/model-name"');
export type ModelId = z.infer<typeof ModelIdSchema>;

/**
 * Model choices for a council. Every field is optional: an unset field inherits, from the
 * most specific to the least — sub-agent → council `subAgent` → the user's default →
 * the server's default (and likewise for members with `member`).
 */
export const CouncilModelsSchema = z.strictObject({
  /** Members (the council tier) without a model of their own. */
  member: ModelIdSchema.optional(),
  /** Sub-agents without a model of their own. */
  subAgent: ModelIdSchema.optional(),
});
export type CouncilModels = z.infer<typeof CouncilModelsSchema>;

/** What the Head of Council is called when a council does not name it. */
export const DEFAULT_HEAD_NAME = 'Head of Council';
export const MAX_HEAD_INSTRUCTIONS = 2000;

/**
 * The Head of Council: a session-level agent every council has. It is not a member (no lane,
 * no seat, not counted in MAX_AGENTS); it talks to the user in a private chat, summarises the
 * session and runs the floor. Every field is optional.
 */
export const CouncilHeadSchema = z.strictObject({
  /** Display name; DEFAULT_HEAD_NAME when unset. */
  name: requiredText('Head name', 60).optional(),
  /** Extra guidance for how the Head runs this council ("push for a decision", …). */
  instructions: requiredText('Head instructions', MAX_HEAD_INSTRUCTIONS).optional(),
  /** The Head's model; unset inherits like a member's (see headModelOf). */
  model: ModelIdSchema.optional(),
});
export type CouncilHead = z.infer<typeof CouncilHeadSchema>;

/**
 * Who may search the web during a session. Searching costs money per call (OpenRouter's web
 * plugin), so it is off unless a council turns it on. Links the user sends are read either way.
 */
export const WEB_SEARCH_MODES = ['off', 'sub_agents', 'everyone'] as const;
export type WebSearchMode = (typeof WEB_SEARCH_MODES)[number];

export const CouncilWebSchema = z.strictObject({
  /** `sub_agents`: each sub-agent searches for its task; `everyone`: members too. */
  search: z.enum(WEB_SEARCH_MODES).optional(),
});
export type CouncilWeb = z.infer<typeof CouncilWebSchema>;

/** How each mode reads in the editor and in proposals. */
export const WEB_SEARCH_LABELS: Record<WebSearchMode, string> = {
  off: 'Off',
  sub_agents: 'Sub-agents search',
  everyone: 'Sub-agents and members search',
};

/** The council's web-search mode; `off` when it sets none. */
export function webSearchModeOf(council: { readonly web?: CouncilWeb | undefined }): WebSearchMode {
  return council.web?.search ?? 'off';
}

export const SubAgentSchema = z.strictObject({
  id: SubAgentIdSchema,
  name: requiredText('Sub-agent name', 60),
  task: requiredText('Sub-agent task', 240),
  kind: z.enum(SUB_AGENT_KINDS),
  /** Must be a subset of the parent agent's in-scope tags. */
  scopeTags: z.array(ScopeTagSchema).min(1, 'A sub-agent needs at least one scope tag'),
  /** This sub-agent's model; unset inherits (see CouncilModelsSchema). */
  model: ModelIdSchema.optional(),
});

export const CouncilAgentSchema = z.strictObject({
  id: AgentIdSchema,
  name: requiredText('Agent name', 60),
  roleTitle: requiredText('Role title', 80),
  color: HexColorSchema,
  avatar: z.strictObject({ shape: z.enum(AVATAR_SHAPES) }),
  voice: VoiceProfileSchema.optional(),
  /** This member's model; unset inherits (see CouncilModelsSchema). */
  model: ModelIdSchema.optional(),
  scope: z.strictObject({
    summary: requiredText('Scope summary', 280),
    in: z.array(ScopeItemSchema).min(1, 'An agent needs at least one in-scope item'),
    out: z.array(OutOfScopeRuleSchema),
  }),
  /** Other agents' tags whose claims affect this agent's domain (cross-exam + domain pings). */
  watches: z.array(ScopeTagSchema),
  subAgents: z
    .array(SubAgentSchema)
    .min(MIN_SUB_AGENTS, `An agent needs at least ${MIN_SUB_AGENTS} sub-agents`)
    .max(MAX_SUB_AGENTS, `An agent can have at most ${MAX_SUB_AGENTS} sub-agents`),
});

const CouncilConfigObjectSchema = z.strictObject({
  schemaVersion: z.literal(COUNCIL_SCHEMA_VERSION),
  id: CouncilIdSchema,
  name: requiredText('Council name', 80),
  description: requiredText('Council description', 400),
  /** Default models for this council's members and sub-agents. */
  models: CouncilModelsSchema.optional(),
  /** The Head of Council's name, instructions and model; defaults when absent. */
  head: CouncilHeadSchema.optional(),
  /** Web search for sub-agents and members; off when absent. */
  web: CouncilWebSchema.optional(),
  agents: z
    .array(CouncilAgentSchema)
    .min(MIN_AGENTS, `A council needs at least ${MIN_AGENTS} agents`)
    .max(MAX_AGENTS, `A council can have at most ${MAX_AGENTS} agents`),
});

type CouncilShape = z.infer<typeof CouncilConfigObjectSchema>;

/**
 * Cross-field governance rules. Each issue carries a precise path so the council editor
 * can highlight the offending field.
 */
function checkCouncilInvariants(council: CouncilShape, ctx: z.RefinementCtx): void {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: 'custom', path, message });

  const agentIds = new Map<AgentId, number>();
  const subAgentIds = new Map<SubAgentId, string>();
  const tagOwners = new Map<ScopeTag, AgentId>();

  council.agents.forEach((agent, a) => {
    if (RESERVED_AGENT_IDS.has(agent.id)) {
      issue(['agents', a, 'id'], `"${agent.id}" is reserved (used by @${agent.id} mentions)`);
    }
    if (agentIds.has(agent.id)) issue(['agents', a, 'id'], `Duplicate agent id "${agent.id}"`);
    agentIds.set(agent.id, a);
  });

  council.agents.forEach((agent, a) => {
    agent.scope.in.forEach((item, i) => {
      const owner = tagOwners.get(item.tag);
      if (owner !== undefined) {
        issue(
          ['agents', a, 'scope', 'in', i, 'tag'],
          owner === agent.id
            ? `Scope tag "${item.tag}" is listed twice`
            : `Scope tag "${item.tag}" is already owned by "${owner}"; each tag has exactly one owner`,
        );
      } else {
        tagOwners.set(item.tag, agent.id);
      }
    });
  });

  council.agents.forEach((agent, a) => {
    const ownTags = new Set(agent.scope.in.map((s) => s.tag));

    agent.subAgents.forEach((sub, s) => {
      const clash = subAgentIds.get(sub.id) ?? (agentIds.has(sub.id) ? 'an agent' : undefined);
      if (clash !== undefined) {
        issue(
          ['agents', a, 'subAgents', s, 'id'],
          `Sub-agent id "${sub.id}" is already used by ${clash}`,
        );
      }
      subAgentIds.set(sub.id, `"${agent.id}"`);
      sub.scopeTags.forEach((tag, t) => {
        if (!ownTags.has(tag)) {
          issue(
            ['agents', a, 'subAgents', s, 'scopeTags', t],
            `Sub-agent tag "${tag}" is not in ${agent.name}'s in-scope list`,
          );
        }
      });
    });

    agent.scope.out.forEach((rule, r) => {
      if (rule.deferTo === agent.id) {
        issue(['agents', a, 'scope', 'out', r, 'deferTo'], 'An agent cannot defer to itself');
      } else if (!agentIds.has(rule.deferTo)) {
        issue(['agents', a, 'scope', 'out', r, 'deferTo'], `Unknown agent "${rule.deferTo}"`);
      }
    });

    const seenWatches = new Set<ScopeTag>();
    agent.watches.forEach((tag, w) => {
      const owner = tagOwners.get(tag);
      if (seenWatches.has(tag)) {
        issue(['agents', a, 'watches', w], `Tag "${tag}" is watched twice`);
      } else if (owner === undefined) {
        issue(['agents', a, 'watches', w], `No agent owns the watched tag "${tag}"`);
      } else if (owner === agent.id) {
        issue(['agents', a, 'watches', w], `An agent cannot watch its own tag "${tag}"`);
      }
      seenWatches.add(tag);
    });
  });
}

export const CouncilConfigSchema = CouncilConfigObjectSchema.superRefine(checkCouncilInvariants);

export type VoiceProfile = z.infer<typeof VoiceProfileSchema>;
export type ScopeItem = z.infer<typeof ScopeItemSchema>;
export type OutOfScopeRule = z.infer<typeof OutOfScopeRuleSchema>;
export type SubAgent = z.infer<typeof SubAgentSchema>;
export type CouncilAgent = z.infer<typeof CouncilAgentSchema>;
export type CouncilConfig = z.infer<typeof CouncilConfigSchema>;
/** Authoring shape (before defaults/normalisation), used by presets and the JSON editor. */
export type CouncilConfigInput = z.input<typeof CouncilConfigSchema>;

export interface ConfigIssue {
  /** Dotted path into the config, e.g. `agents.2.subAgents.0.scopeTags.1`. Empty for root issues. */
  path: string;
  message: string;
}

export type ParseCouncilResult =
  { ok: true; council: CouncilConfig } | { ok: false; issues: ConfigIssue[] };

/** Validates untrusted council JSON (editor, import, API) into a typed config or a list of issues. */
export function parseCouncilConfig(input: unknown): ParseCouncilResult {
  const result = CouncilConfigSchema.safeParse(input);
  if (result.success) return { ok: true, council: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((i) => ({
      path: i.path.map(String).join('.'),
      message: i.message,
    })),
  };
}
