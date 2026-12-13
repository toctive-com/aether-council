import { z } from 'zod';
import {
  AVATAR_SHAPES,
  HexColorSchema,
  MAX_AGENTS,
  MAX_HEAD_INSTRUCTIONS,
  MAX_SUB_AGENTS,
  MIN_AGENTS,
  MIN_SUB_AGENTS,
  ModelIdSchema,
  SUB_AGENT_KINDS,
  WEB_SEARCH_MODES,
  parseCouncilConfig,
  requiredText,
  type ConfigIssue,
  type CouncilAgent,
  type CouncilConfig,
} from '../schema/council.js';
import {
  buildMember,
  buildSubAgent,
  defaultCouncilDescription,
  defaultSignals,
  laneTag,
  normalizeSignals,
  resolveDeferralTarget,
  resolveMember,
  resolveOwnLane,
  resolveSubAgent,
  resolveSubAgentLanes,
  resolveWatchTags,
} from './defaults.js';
import {
  NewLaneInputSchema,
  NewMemberInputSchema,
  NewSubAgentInputSchema,
  ReferenceSchema,
} from './inputs.js';
import { issueAt, listForHumans, normalizeName } from './resolve.js';

/**
 * Council edit operations: small, named, validated steps the assistant proposes and the
 * user confirms. `applyCouncilEdits` runs them in order on a copy, reports cascades in
 * plain language, and validates the result exactly like the council API does.
 *
 * Everywhere a member is referenced (`memberId`, `to`) its id or case-insensitive name is
 * accepted; sub-agents likewise by id or name, lanes by tag or label.
 */

/** Requires at least one defined key, so an empty `changes` object is a clear error. */
const atLeastOneChange = <T extends Record<string, unknown>>(changes: T) =>
  Object.values(changes).some((value) => value !== undefined);
const NO_CHANGES = 'List at least one change';

/** A model id, or null to clear it so the choice is inherited again. */
const ModelChoiceSchema = ModelIdSchema.nullable();

const MemberChangesSchema = z
  .strictObject({
    name: requiredText('Agent name', 60).optional(),
    roleTitle: requiredText('Role title', 80).optional(),
    scopeSummary: requiredText('Scope summary', 280).optional(),
    color: HexColorSchema.optional(),
    shape: z.enum(AVATAR_SHAPES).optional(),
    model: ModelChoiceSchema.optional(),
  })
  .refine(atLeastOneChange, NO_CHANGES);

const SubAgentChangesSchema = z
  .strictObject({
    name: requiredText('Sub-agent name', 60).optional(),
    task: requiredText('Sub-agent task', 240).optional(),
    kind: z.enum(SUB_AGENT_KINDS).optional(),
    lanes: z.array(ReferenceSchema).min(1, 'A sub-agent needs at least one lane').optional(),
    model: ModelChoiceSchema.optional(),
  })
  .refine(atLeastOneChange, NO_CHANGES);

const CouncilModelChangesSchema = z
  .strictObject({
    member: ModelChoiceSchema.optional(),
    subAgent: ModelChoiceSchema.optional(),
  })
  .refine(atLeastOneChange, NO_CHANGES);

/** The Head of Council's settings; null clears one (default name, no instructions, inherit). */
const HeadChangesSchema = z
  .strictObject({
    name: requiredText('Head name', 60).nullable().optional(),
    instructions: requiredText('Head instructions', MAX_HEAD_INSTRUCTIONS).nullable().optional(),
    model: ModelChoiceSchema.optional(),
  })
  .refine(atLeastOneChange, NO_CHANGES);

const op = <T extends string, S extends z.ZodRawShape>(name: T, shape: S) =>
  z.strictObject({ op: z.literal(name), ...shape });

export const CouncilEditSchema = z.discriminatedUnion('op', [
  op('rename_council', { name: requiredText('Council name', 80) }),
  op('set_description', { description: requiredText('Council description', 400) }),
  /** The council-wide models for members and for sub-agents; null clears one (inherit). */
  op('set_council_models', { models: CouncilModelChangesSchema }),
  /** The Head of Council's name, instructions and model; null resets one to its default. */
  op('set_head', { head: HeadChangesSchema }),
  /** Who searches the web in this council's sessions; `off` removes the setting. */
  op('set_web_search', { search: z.enum(WEB_SEARCH_MODES) }),
  op('add_member', { member: NewMemberInputSchema }),
  op('update_member', { memberId: ReferenceSchema, changes: MemberChangesSchema }),
  /** Also drops other members' deferrals to it and watches of its lanes (reported in notes). */
  op('remove_member', { memberId: ReferenceSchema }),
  op('add_lane', { memberId: ReferenceSchema, lane: NewLaneInputSchema }),
  /** `tag` accepts the lane's tag or label. Drops the tag from sub-agents and others' watches. */
  op('remove_lane', { memberId: ReferenceSchema, tag: ReferenceSchema }),
  op('add_sub_agent', { memberId: ReferenceSchema, subAgent: NewSubAgentInputSchema }),
  op('update_sub_agent', {
    memberId: ReferenceSchema,
    subAgentId: ReferenceSchema,
    changes: SubAgentChangesSchema,
  }),
  op('remove_sub_agent', { memberId: ReferenceSchema, subAgentId: ReferenceSchema }),
  /** Adds an out-of-scope rule; re-targets it if the member already defers on that topic. */
  op('add_deferral', {
    memberId: ReferenceSchema,
    topic: requiredText('Out-of-scope topic', 120),
    to: ReferenceSchema,
  }),
  op('remove_deferral', { memberId: ReferenceSchema, topic: ReferenceSchema }),
  /** Replaces the member's watched lanes (other members' tags or labels; empty clears them). */
  op('set_watches', { memberId: ReferenceSchema, tags: z.array(ReferenceSchema) }),
]);

export type CouncilEdit = z.infer<typeof CouncilEditSchema>;
export type CouncilEditOp = CouncilEdit['op'];
export const COUNCIL_EDIT_OPS = CouncilEditSchema.options.map(
  (option) => option.shape.op.value,
) as readonly CouncilEditOp[];

export type ApplyCouncilEditsResult =
  { ok: true; council: CouncilConfig; notes: string[] } | { ok: false; issues: ConfigIssue[] };

/* --------------------------------------------------------------- handlers */

/** Mutable working state: a private copy of the council plus the cascade notes so far. */
interface EditContext {
  readonly council: CouncilConfig;
  readonly notes: string[];
}

type Handler<K extends CouncilEditOp> = (
  ctx: EditContext,
  edit: Extract<CouncilEdit, { op: K }>,
) => readonly ConfigIssue[];

/** Returned by a handler that applied cleanly. */
const ok: readonly ConfigIssue[] = Object.freeze([]);
const fail = (path: string | (string | number)[], message: string): ConfigIssue[] => [
  issueAt(Array.isArray(path) ? path : [path], message),
];

/** Resolves `memberId` against the working council, or explains the miss. */
function findMember(
  ctx: EditContext,
  ref: string,
  path = 'memberId',
): { ok: true; member: CouncilAgent } | { ok: false; issues: ConfigIssue[] } {
  const found = resolveMember(ctx.council.agents, ref);
  return found.ok
    ? { ok: true, member: found.value }
    : { ok: false, issues: fail(path, found.message) };
}

function laneLabel(council: CouncilConfig, tag: string): string {
  for (const agent of council.agents) {
    const item = agent.scope.in.find((i) => i.tag === tag);
    if (item) return `${agent.name}'s "${item.label}" lane`;
  }
  return `"${tag}"`;
}

/** Removes `tags` from every other member's watches, noting each one. */
function dropWatches(ctx: EditContext, tags: ReadonlySet<string>, labels: Map<string, string>) {
  for (const agent of ctx.council.agents) {
    const kept = agent.watches.filter((tag) => !tags.has(tag));
    for (const tag of agent.watches) {
      if (tags.has(tag))
        ctx.notes.push(`${agent.name} no longer watches ${labels.get(tag) ?? tag}`);
    }
    agent.watches = kept;
  }
}

const handlers: { [K in CouncilEditOp]: Handler<K> } = {
  rename_council(ctx, edit) {
    ctx.council.name = edit.name.trim();
    return ok;
  },

  set_description(ctx, edit) {
    ctx.council.description = edit.description.trim();
    return ok;
  },

  set_council_models(ctx, edit) {
    const models = { ...ctx.council.models };
    for (const role of ['member', 'subAgent'] as const) {
      const choice = edit.models[role];
      if (choice === null) delete models[role];
      else if (choice !== undefined) models[role] = choice.trim();
    }
    if (Object.keys(models).length > 0) ctx.council.models = models;
    else delete ctx.council.models;
    return ok;
  },

  set_head(ctx, edit) {
    const head = { ...ctx.council.head };
    for (const field of ['name', 'instructions', 'model'] as const) {
      const value = edit.head[field];
      if (value === null) delete head[field];
      else if (value !== undefined) head[field] = value.trim();
    }
    if (Object.keys(head).length > 0) ctx.council.head = head;
    else delete ctx.council.head;
    return ok;
  },

  set_web_search(ctx, edit) {
    if (edit.search === 'off') delete ctx.council.web;
    else ctx.council.web = { ...ctx.council.web, search: edit.search };
    return ok;
  },

  add_member(ctx, edit) {
    if (ctx.council.agents.length >= MAX_AGENTS) {
      return fail(
        'member',
        `The council already has ${MAX_AGENTS} members, the maximum; remove one before adding "${edit.member.name}".`,
      );
    }
    const built = buildMember(edit.member, ctx.council);
    if (!built.ok) {
      return built.issues.map((i) => ({ ...i, path: i.path ? `member.${i.path}` : 'member' }));
    }
    ctx.council.agents.push(built.member);
    return ok;
  },

  update_member(ctx, edit) {
    const found = findMember(ctx, edit.memberId);
    if (!found.ok) return found.issues;
    const { member } = found;
    const { name, roleTitle, scopeSummary, color, shape, model } = edit.changes;
    if (name !== undefined) {
      const clash = ctx.council.agents.find(
        (a) => a.id !== member.id && normalizeName(a.name) === normalizeName(name),
      );
      if (clash) {
        return fail(
          ['changes', 'name'],
          `Another member is already named "${clash.name}" (${clash.id}); names must be unique.`,
        );
      }
      member.name = name.trim();
    }
    if (roleTitle !== undefined) member.roleTitle = roleTitle.trim();
    if (scopeSummary !== undefined) member.scope.summary = scopeSummary.trim();
    if (color !== undefined) member.color = color;
    if (shape !== undefined) member.avatar = { ...member.avatar, shape };
    if (model === null) delete member.model;
    else if (model !== undefined) member.model = model.trim();
    return ok;
  },

  remove_member(ctx, edit) {
    const found = findMember(ctx, edit.memberId);
    if (!found.ok) return found.issues;
    const { member } = found;
    if (ctx.council.agents.length <= MIN_AGENTS) {
      return fail(
        'memberId',
        `A council needs at least ${MIN_AGENTS} members; add another member before removing ${member.name}.`,
      );
    }
    const labels = new Map(
      member.scope.in.map((item) => [item.tag, `${member.name}'s "${item.label}" lane`]),
    );
    const council = ctx.council;
    council.agents = council.agents.filter((a) => a.id !== member.id);
    for (const other of council.agents) {
      for (const rule of other.scope.out) {
        if (rule.deferTo === member.id) {
          ctx.notes.push(`${other.name} no longer defers to ${member.name} on ${rule.topic}`);
        }
      }
      other.scope.out = other.scope.out.filter((rule) => rule.deferTo !== member.id);
    }
    dropWatches(ctx, new Set(labels.keys()), labels);
    return ok;
  },

  add_lane(ctx, edit) {
    const found = findMember(ctx, edit.memberId);
    if (!found.ok) return found.issues;
    const { member } = found;
    const label = edit.lane.label.trim();
    const existing = member.scope.in.find(
      (item) => normalizeName(item.label) === normalizeName(label),
    );
    if (existing) {
      return fail(['lane', 'label'], `${member.name} already has a lane "${existing.label}".`);
    }
    const taken = new Set(ctx.council.agents.flatMap((a) => a.scope.in.map((item) => item.tag)));
    const signals = normalizeSignals(edit.lane.signals ?? []);
    member.scope.in.push({
      tag: laneTag(member.id, label, taken),
      label,
      signals: signals.length > 0 ? signals : defaultSignals(label),
    });
    return ok;
  },

  remove_lane(ctx, edit) {
    const found = findMember(ctx, edit.memberId);
    if (!found.ok) return found.issues;
    const { member } = found;
    const lane = resolveOwnLane(member, edit.tag);
    if (!lane.ok) return fail('tag', lane.message);
    const { tag, label } = lane.value;
    if (member.scope.in.length === 1) {
      return fail(
        'tag',
        `"${label}" is ${member.name}'s only lane; add another lane before removing it.`,
      );
    }
    const stranded = member.subAgents.filter(
      (s) => s.scopeTags.length === 1 && s.scopeTags[0] === tag,
    );
    if (stranded.length > 0) {
      return fail(
        'tag',
        `Removing "${label}" would leave ${listForHumans(stranded.map((s) => `"${s.name}"`))} with no lanes; give ${stranded.length === 1 ? 'it' : 'them'} another lane (update_sub_agent) or remove ${stranded.length === 1 ? 'it' : 'them'} first.`,
      );
    }
    const labelText = laneLabel(ctx.council, tag);
    member.scope.in = member.scope.in.filter((item) => item.tag !== tag);
    for (const sub of member.subAgents) {
      if (sub.scopeTags.includes(tag)) {
        sub.scopeTags = sub.scopeTags.filter((t) => t !== tag);
        ctx.notes.push(`${sub.name} no longer covers ${labelText}`);
      }
    }
    dropWatches(ctx, new Set([tag]), new Map([[tag, labelText]]));
    return ok;
  },

  add_sub_agent(ctx, edit) {
    const found = findMember(ctx, edit.memberId);
    if (!found.ok) return found.issues;
    const { member } = found;
    if (member.subAgents.length >= MAX_SUB_AGENTS) {
      return fail(
        'subAgent',
        `${member.name} already has ${MAX_SUB_AGENTS} sub-agents, the maximum; remove one before adding "${edit.subAgent.name}".`,
      );
    }
    const clash = member.subAgents.find(
      (s) => normalizeName(s.name) === normalizeName(edit.subAgent.name),
    );
    if (clash) {
      return fail(['subAgent', 'name'], `${member.name} already has a sub-agent "${clash.name}".`);
    }
    const built = buildSubAgent(edit.subAgent, member, ctx.council);
    if (!built.ok) {
      return built.issues.map((i) => ({ ...i, path: i.path ? `subAgent.${i.path}` : 'subAgent' }));
    }
    member.subAgents.push(built.subAgent);
    return ok;
  },

  update_sub_agent(ctx, edit) {
    const found = findMember(ctx, edit.memberId);
    if (!found.ok) return found.issues;
    const { member } = found;
    const resolved = resolveSubAgent(member, edit.subAgentId);
    if (!resolved.ok) return fail('subAgentId', resolved.message);
    const sub = resolved.value;
    const { name, task, kind, lanes, model } = edit.changes;
    if (name !== undefined) {
      const clash = member.subAgents.find(
        (s) => s.id !== sub.id && normalizeName(s.name) === normalizeName(name),
      );
      if (clash) {
        return fail(['changes', 'name'], `${member.name} already has a sub-agent "${clash.name}".`);
      }
      sub.name = name.trim();
    }
    if (task !== undefined) sub.task = task.trim();
    if (kind !== undefined) sub.kind = kind;
    if (lanes !== undefined) {
      const tags = resolveSubAgentLanes(member, lanes, ['changes', 'lanes']);
      if (!tags.ok) return tags.issues;
      sub.scopeTags = tags.tags;
    }
    if (model === null) delete sub.model;
    else if (model !== undefined) sub.model = model.trim();
    return ok;
  },

  remove_sub_agent(ctx, edit) {
    const found = findMember(ctx, edit.memberId);
    if (!found.ok) return found.issues;
    const { member } = found;
    const resolved = resolveSubAgent(member, edit.subAgentId);
    if (!resolved.ok) return fail('subAgentId', resolved.message);
    if (member.subAgents.length <= MIN_SUB_AGENTS) {
      return fail(
        'subAgentId',
        `${member.name} needs at least ${MIN_SUB_AGENTS} sub-agents; add another before removing "${resolved.value.name}".`,
      );
    }
    member.subAgents = member.subAgents.filter((s) => s.id !== resolved.value.id);
    return ok;
  },

  add_deferral(ctx, edit) {
    const found = findMember(ctx, edit.memberId);
    if (!found.ok) return found.issues;
    const { member } = found;
    const target = resolveDeferralTarget(ctx.council.agents, member, edit.to);
    if (!target.ok) return fail('to', target.message);
    const topic = edit.topic.trim();
    const targetName =
      ctx.council.agents.find((a) => a.id === target.deferTo)?.name ?? target.deferTo;
    const existing = member.scope.out.find(
      (rule) => normalizeName(rule.topic) === normalizeName(topic),
    );
    if (existing === undefined) {
      member.scope.out.push({ topic, deferTo: target.deferTo });
      return ok;
    }
    if (existing.deferTo === target.deferTo) {
      return fail(
        'topic',
        `${member.name} already defers to ${targetName} on "${existing.topic}".`,
      );
    }
    const previous =
      ctx.council.agents.find((a) => a.id === existing.deferTo)?.name ?? existing.deferTo;
    existing.deferTo = target.deferTo;
    ctx.notes.push(
      `${member.name} now defers to ${targetName} on ${existing.topic} (was ${previous})`,
    );
    return ok;
  },

  remove_deferral(ctx, edit) {
    const found = findMember(ctx, edit.memberId);
    if (!found.ok) return found.issues;
    const { member } = found;
    const wanted = normalizeName(edit.topic);
    if (!member.scope.out.some((rule) => normalizeName(rule.topic) === wanted)) {
      return fail(
        'topic',
        member.scope.out.length === 0
          ? `${member.name} has no deferrals.`
          : `${member.name} has no deferral on "${edit.topic}". Its deferrals: ${listForHumans(member.scope.out.map((r) => `"${r.topic}"`))}.`,
      );
    }
    member.scope.out = member.scope.out.filter((rule) => normalizeName(rule.topic) !== wanted);
    return ok;
  },

  set_watches(ctx, edit) {
    const found = findMember(ctx, edit.memberId);
    if (!found.ok) return found.issues;
    const tags = resolveWatchTags(ctx.council.agents, found.member.id, edit.tags, ['tags']);
    if (!tags.ok) return tags.issues;
    found.member.watches = tags.tags;
    return ok;
  },
};

function runEdit<K extends CouncilEditOp>(ctx: EditContext, edit: Extract<CouncilEdit, { op: K }>) {
  return (handlers[edit.op] as Handler<K>)(ctx, edit);
}

/**
 * Applies `edits` in order to a copy of `council` (the input is never mutated). Stops at the
 * first edit that cannot apply; its issues are prefixed with `edits.<index>`. The final
 * council is validated with `parseCouncilConfig`, whose issues use config paths
 * (`agents.2.watches.0`). `notes` lists every cascade in plain language
 * ("Product & Scope no longer defers to Economics on pricing").
 */
export function applyCouncilEdits(
  council: CouncilConfig,
  edits: readonly CouncilEdit[],
): ApplyCouncilEditsResult {
  // A council is plain JSON data; this deep copy also works where `structuredClone` is not
  // typed (the shared build targets bare ES with no DOM or Node lib).
  const copy = JSON.parse(JSON.stringify(council)) as CouncilConfig;
  const ctx: EditContext = { council: copy, notes: [] };
  for (const [index, edit] of edits.entries()) {
    const issues = runEdit(ctx, edit);
    if (issues.length > 0) {
      return {
        ok: false,
        issues: issues.map((i) => ({
          path: i.path ? `edits.${index}.${i.path}` : `edits.${index}`,
          message: i.message,
        })),
      };
    }
  }
  refreshGeneratedDescription(council, ctx, edits);
  const parsed = parseCouncilConfig(ctx.council);
  return parsed.ok ? { ok: true, council: parsed.council, notes: ctx.notes } : parsed;
}

/**
 * A description that is still the generated one ("X: a council of 3 members — A, B and C.")
 * would go stale when members are added, removed or renamed, or the council is renamed. It is
 * regenerated (and noted) when it matched the generated text before the edits. A description
 * someone wrote, or one set by these same edits, is never touched.
 */
function refreshGeneratedDescription(
  before: CouncilConfig,
  ctx: EditContext,
  edits: readonly CouncilEdit[],
): void {
  if (edits.some((e) => e.op === 'set_description')) return;
  if (before.description !== defaultCouncilDescription(before.name, before.agents)) return;
  const fresh = defaultCouncilDescription(ctx.council.name, ctx.council.agents);
  if (fresh === ctx.council.description) return;
  ctx.council.description = fresh;
  ctx.notes.push('The generated description now matches the new name and members');
}
