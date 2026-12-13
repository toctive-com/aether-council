import { z } from 'zod';
import {
  WEB_SEARCH_LABELS,
  webSearchModeOf,
  type CouncilAgent,
  type CouncilConfig,
  type OutOfScopeRule,
  type ScopeItem,
  type SubAgent,
  type VoiceProfile,
} from '../schema/council.js';

/**
 * A structured, serialisable description of what changes between two versions of a
 * council, shaped for a proposal card: "Legal added", "Economics: 1 lane removed, now
 * defers to Security on compliance". Field values are display strings so the UI can render
 * any change uniformly as `before → after`.
 */

const FieldChangeSchema = z.strictObject({
  field: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
});

const MemberRefSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  roleTitle: z.string(),
  color: z.string(),
  shape: z.string(),
});

const LaneRefSchema = z.strictObject({ tag: z.string(), label: z.string() });

const LaneChangeSchema = z.strictObject({
  tag: z.string(),
  label: z.string(),
  fields: z.array(FieldChangeSchema),
});

const SubAgentRefSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  scopeTags: z.array(z.string()),
});

const SubAgentChangeSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  fields: z.array(FieldChangeSchema),
});

const DeferralRefSchema = z.strictObject({
  topic: z.string(),
  deferTo: z.string(),
  /** Display name of the target, resolved in whichever council version still has it. */
  deferToName: z.string(),
});

const WatchRefSchema = z.strictObject({
  tag: z.string(),
  /** Owner and label of the tag, when some version of the council still defines it. */
  ownerId: z.string().nullable(),
  label: z.string().nullable(),
});

const MemberChangeSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  fields: z.array(FieldChangeSchema),
  lanesAdded: z.array(LaneRefSchema),
  lanesRemoved: z.array(LaneRefSchema),
  lanesChanged: z.array(LaneChangeSchema),
  subAgentsAdded: z.array(SubAgentRefSchema),
  subAgentsRemoved: z.array(SubAgentRefSchema),
  subAgentsChanged: z.array(SubAgentChangeSchema),
  deferralsAdded: z.array(DeferralRefSchema),
  deferralsRemoved: z.array(DeferralRefSchema),
  watchesAdded: z.array(WatchRefSchema),
  watchesRemoved: z.array(WatchRefSchema),
});

export const CouncilDiffSchema = z.strictObject({
  /** `create`: before is null; `delete`: after is null; `edit`: both exist. */
  kind: z.enum(['create', 'delete', 'edit']),
  councilId: z.string(),
  /** Council-level fields: `name`, `description`, `membersModel`, `subAgentsModel`,
   * `headName`, `headInstructions`, `headModel`, `webSearch`. A null model is an inherited
   * one; a null head name is the default name; a null web search is off. */
  fields: z.array(FieldChangeSchema),
  membersAdded: z.array(MemberRefSchema),
  membersRemoved: z.array(MemberRefSchema),
  /** Only members present in both versions with at least one change. */
  membersChanged: z.array(MemberChangeSchema),
});

export type FieldChange = z.infer<typeof FieldChangeSchema>;
export type MemberRef = z.infer<typeof MemberRefSchema>;
export type MemberChange = z.infer<typeof MemberChangeSchema>;
export type CouncilDiff = z.infer<typeof CouncilDiffSchema>;

/* ---------------------------------------------------------------- helpers */

function fieldChanges(
  pairs: readonly (readonly [field: string, before: string | null, after: string | null])[],
): FieldChange[] {
  return pairs
    .filter(([, before, after]) => before !== after)
    .map(([field, before, after]) => ({ field, before, after }));
}

/** The council's web search as a display string; null when off (or no council). */
function webSearchLabel(council: CouncilConfig | null): string | null {
  const mode = council ? webSearchModeOf(council) : 'off';
  return mode === 'off' ? null : WEB_SEARCH_LABELS[mode];
}

/** Items of `a` whose key is not in `b`. */
function missingFrom<T>(a: readonly T[], b: readonly T[], key: (item: T) => string): T[] {
  const keys = new Set(b.map(key));
  return a.filter((item) => !keys.has(key(item)));
}

function formatVoice(voice: VoiceProfile | undefined): string | null {
  if (voice === undefined) return null;
  const hint = voice.voiceHint ? `, voice "${voice.voiceHint}"` : '';
  return `rate ${voice.rate}, pitch ${voice.pitch}${hint}`;
}

const memberRef = (agent: CouncilAgent): MemberRef => ({
  id: agent.id,
  name: agent.name,
  roleTitle: agent.roleTitle,
  color: agent.color,
  shape: agent.avatar.shape,
});

const laneRef = (item: ScopeItem) => ({ tag: item.tag, label: item.label });

const subAgentRef = (sub: SubAgent) => ({
  id: sub.id,
  name: sub.name,
  kind: sub.kind,
  scopeTags: [...sub.scopeTags],
});

const deferralKey = (rule: OutOfScopeRule) => `${rule.topic}\u0000${rule.deferTo}`;

/* ------------------------------------------------------------- member diff */

/** Looks a member or tag up in the newer version first, then the older one. */
interface Lookup {
  agentName(id: string): string;
  tagInfo(tag: string): { ownerId: string; label: string } | undefined;
}

function lookupOver(councils: readonly (CouncilConfig | null)[]): Lookup {
  const names = new Map<string, string>();
  const tags = new Map<string, { ownerId: string; label: string }>();
  for (const council of councils) {
    for (const agent of council?.agents ?? []) {
      if (!names.has(agent.id)) names.set(agent.id, agent.name);
      for (const item of agent.scope.in) {
        if (!tags.has(item.tag)) tags.set(item.tag, { ownerId: agent.id, label: item.label });
      }
    }
  }
  return {
    agentName: (id) => names.get(id) ?? id,
    tagInfo: (tag) => tags.get(tag),
  };
}

function diffMember(before: CouncilAgent, after: CouncilAgent, lookup: Lookup): MemberChange {
  const deferral = (rule: OutOfScopeRule) => ({
    topic: rule.topic,
    deferTo: rule.deferTo,
    deferToName: lookup.agentName(rule.deferTo),
  });
  const watch = (tag: string) => {
    const info = lookup.tagInfo(tag);
    return { tag, ownerId: info?.ownerId ?? null, label: info?.label ?? null };
  };

  const beforeLanes = new Map(before.scope.in.map((item) => [item.tag, item]));
  const lanesChanged = after.scope.in.flatMap((item) => {
    const old = beforeLanes.get(item.tag);
    if (old === undefined) return [];
    const fields = fieldChanges([
      ['label', old.label, item.label],
      ['signals', old.signals.join(', '), item.signals.join(', ')],
    ]);
    return fields.length > 0 ? [{ tag: item.tag, label: item.label, fields }] : [];
  });

  const beforeSubs = new Map(before.subAgents.map((sub) => [sub.id, sub]));
  const subAgentsChanged = after.subAgents.flatMap((sub) => {
    const old = beforeSubs.get(sub.id);
    if (old === undefined) return [];
    const fields = fieldChanges([
      ['name', old.name, sub.name],
      ['task', old.task, sub.task],
      ['kind', old.kind, sub.kind],
      ['scopeTags', old.scopeTags.join(', '), sub.scopeTags.join(', ')],
      ['model', old.model ?? null, sub.model ?? null],
    ]);
    return fields.length > 0 ? [{ id: sub.id, name: sub.name, fields }] : [];
  });

  return {
    id: after.id,
    name: after.name,
    fields: fieldChanges([
      ['name', before.name, after.name],
      ['roleTitle', before.roleTitle, after.roleTitle],
      ['scopeSummary', before.scope.summary, after.scope.summary],
      ['color', before.color.toLowerCase(), after.color.toLowerCase()],
      ['shape', before.avatar.shape, after.avatar.shape],
      ['voice', formatVoice(before.voice), formatVoice(after.voice)],
      ['model', before.model ?? null, after.model ?? null],
    ]),
    lanesAdded: missingFrom(after.scope.in, before.scope.in, (i) => i.tag).map(laneRef),
    lanesRemoved: missingFrom(before.scope.in, after.scope.in, (i) => i.tag).map(laneRef),
    lanesChanged,
    subAgentsAdded: missingFrom(after.subAgents, before.subAgents, (s) => s.id).map(subAgentRef),
    subAgentsRemoved: missingFrom(before.subAgents, after.subAgents, (s) => s.id).map(subAgentRef),
    subAgentsChanged,
    deferralsAdded: missingFrom(after.scope.out, before.scope.out, deferralKey).map(deferral),
    deferralsRemoved: missingFrom(before.scope.out, after.scope.out, deferralKey).map(deferral),
    watchesAdded: missingFrom(after.watches, before.watches, (t) => t).map(watch),
    watchesRemoved: missingFrom(before.watches, after.watches, (t) => t).map(watch),
  };
}

/** True when a member change carries no change at all. */
function isEmptyMemberChange(change: MemberChange): boolean {
  const { id: _id, name: _name, ...lists } = change;
  return Object.values(lists).every((list) => list.length === 0);
}

/* ------------------------------------------------------------------ public */

/**
 * What changes from `before` to `after`. `before = null` describes a creation (every member
 * added), `after = null` a deletion (every member removed). Members are matched by id, lanes
 * by tag, sub-agents by id, deferrals by topic and target (a re-target is one removal plus
 * one addition). Member order is not a change.
 */
export function diffCouncils(
  before: CouncilConfig | null,
  after: CouncilConfig | null,
): CouncilDiff {
  const current = after ?? before;
  if (current === null) throw new Error('diffCouncils needs at least one council');
  const lookup = lookupOver([after, before]);
  const beforeAgents = before?.agents ?? [];
  const afterAgents = after?.agents ?? [];
  const beforeById = new Map(beforeAgents.map((agent) => [agent.id, agent]));

  return {
    kind: before === null ? 'create' : after === null ? 'delete' : 'edit',
    councilId: current.id,
    fields: fieldChanges([
      ['name', before?.name ?? null, after?.name ?? null],
      ['description', before?.description ?? null, after?.description ?? null],
      ['membersModel', before?.models?.member ?? null, after?.models?.member ?? null],
      ['subAgentsModel', before?.models?.subAgent ?? null, after?.models?.subAgent ?? null],
      ['headName', before?.head?.name ?? null, after?.head?.name ?? null],
      ['headInstructions', before?.head?.instructions ?? null, after?.head?.instructions ?? null],
      ['headModel', before?.head?.model ?? null, after?.head?.model ?? null],
      ['webSearch', webSearchLabel(before), webSearchLabel(after)],
    ]),
    membersAdded: missingFrom(afterAgents, beforeAgents, (a) => a.id).map(memberRef),
    membersRemoved: missingFrom(beforeAgents, afterAgents, (a) => a.id).map(memberRef),
    membersChanged: afterAgents.flatMap((agent) => {
      const old = beforeById.get(agent.id);
      if (old === undefined) return [];
      const change = diffMember(old, agent, lookup);
      return isEmptyMemberChange(change) ? [] : [change];
    }),
  };
}

/** True when the diff describes no change (an edit that turned out to be a no-op). */
export function isEmptyDiff(diff: CouncilDiff): boolean {
  return (
    diff.kind === 'edit' &&
    diff.fields.length === 0 &&
    diff.membersAdded.length === 0 &&
    diff.membersRemoved.length === 0 &&
    diff.membersChanged.length === 0
  );
}
