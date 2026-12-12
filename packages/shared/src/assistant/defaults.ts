import {
  AVATAR_SHAPES,
  COUNCIL_SCHEMA_VERSION,
  CouncilAgentSchema,
  RESERVED_AGENT_IDS,
  parseCouncilConfig,
  type AvatarShape,
  type ConfigIssue,
  type CouncilAgent,
  type CouncilConfig,
  type OutOfScopeRule,
  type ScopeItem,
  type SubAgent,
  type SubAgentKind,
} from '../schema/council.js';
import type { ScopeTag } from '../schema/ids.js';
import type { NewCouncilInput, NewMemberInput, NewSubAgentInput } from './inputs.js';
import { issueAt, listForHumans, normalizeName, resolveReference } from './resolve.js';

/**
 * Deterministic generators that turn lenient assistant input into a valid council: ids,
 * scope tags, signals, colours and silhouettes. Same input, same output — proposals are
 * reproducible and tests can assert exact values.
 */

const MAX_SLUG_LENGTH = 48;
const MAX_TAG_LENGTH = 64;
const MAX_DOMAIN_LENGTH = 12;
const MAX_SIGNAL_LENGTH = 40;
const MAX_SIGNALS = 24;
const MAX_DESCRIPTION_LENGTH = 400;

/* ------------------------------------------------------------------ slugs */

/** Lowercase ASCII kebab form of free text ("Product & Scope" → "product-scope"). */
function kebab(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Cuts a kebab string to `max` characters without leaving a dangling hyphen. */
function truncateKebab(text: string, max: number): string {
  return text.slice(0, max).replace(/-+$/, '');
}

/** Returns `base`, or `base-2`, `base-3`, … (truncated to fit `max`) — the first one not taken. */
function uniquify(base: string, max: number, isTaken: (candidate: string) => boolean): string {
  if (!isTaken(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${truncateKebab(base, max - suffix.length)}${suffix}`;
    if (!isTaken(candidate)) return candidate;
  }
}

/**
 * A valid, unique slug id (council, agent or sub-agent) derived from display text.
 * Never returns a reserved agent id (`all`), and pads text that is too short or does not
 * start with a letter with `fallback` (itself a valid slug: "member", "sub-agent", …).
 */
export function slugId(text: string, taken: ReadonlySet<string>, fallback = 'item'): string {
  let base = kebab(text);
  if (!/^[a-z]/.test(base)) base = base ? `${fallback}-${base}` : fallback;
  if (base.length < 2) base = `${base}-${fallback}`;
  base = truncateKebab(base, MAX_SLUG_LENGTH);
  return uniquify(
    base,
    MAX_SLUG_LENGTH,
    (candidate) => taken.has(candidate) || RESERVED_AGENT_IDS.has(candidate),
  );
}

/**
 * A valid, unique scope tag for a member's lane: `<domain>.<item>`, where the domain is the
 * first segment of the member id (`product-scope` → `product`) and the item is the kebab
 * label (`Data privacy` → `product.data-privacy`).
 */
export function laneTag(memberId: string, label: string, taken: ReadonlySet<string>): ScopeTag {
  const [firstSegment = ''] = kebab(memberId).split('-');
  const domain = /^[a-z]/.test(firstSegment) ? firstSegment.slice(0, MAX_DOMAIN_LENGTH) : 'lane';
  let item = kebab(label);
  if (!/^[a-z]/.test(item)) item = item ? `lane-${item}` : 'lane';
  const maxItem = MAX_TAG_LENGTH - domain.length - 1;
  return uniquify(`${domain}.${truncateKebab(item, maxItem)}`, MAX_TAG_LENGTH, (candidate) =>
    taken.has(candidate),
  );
}

/* ---------------------------------------------------------------- signals */

/** Words too common to signal a lane; they would make every message ping the member. */
const STOPWORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'into', 'is', 'it',
  'its', 'of', 'on', 'or', 'our', 'that', 'the', 'their', 'this', 'to', 'vs', 'with',
]); // prettier-ignore

/** Lowercase, trimmed, length-bounded, deduplicated signals; invalid entries are dropped. */
export function normalizeSignals(signals: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of signals) {
    const signal = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    if (signal.length < 2 || signal.length > MAX_SIGNAL_LENGTH || out.includes(signal)) continue;
    out.push(signal);
    if (out.length === MAX_SIGNALS) break;
  }
  return out;
}

/**
 * Keyword signals derived from a lane label: its distinct lowercase words of two or more
 * characters, minus stopwords (unless that would leave none). Always returns at least one.
 */
export function defaultSignals(label: string): string[] {
  const words = normalizeSignals(
    label
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 2)
      .map((word) => word.slice(0, MAX_SIGNAL_LENGTH)),
  );
  const meaningful = words.filter((word) => !STOPWORDS.has(word));
  if (meaningful.length > 0) return meaningful;
  if (words.length > 0) return words;
  const whole = normalizeSignals([label.slice(0, MAX_SIGNAL_LENGTH)]);
  return whole.length > 0 ? whole : ['general'];
}

/* --------------------------------------------------------- colours, shapes */

/** Curated member colours, distinct from each other and readable on the hall's dark background. */
export const MEMBER_PALETTE = [
  '#4f8cff',
  '#f2a541',
  '#3ecf8e',
  '#e5534b',
  '#b07cff',
  '#2ec4d6',
  '#ff7eb6',
  '#c9d94a',
  '#ff8a4c',
  '#5fd4a8',
  '#8aa4ff',
  '#f06292',
  '#ffd166',
  '#7bd389',
  '#a78bfa',
  '#4dd0e1',
  '#f4978e',
  '#9ccc65',
  '#e0a3ff',
  '#64b5f6',
] as const;

/** `hsl(h, s, l)` (h in degrees, s and l in 0..1) as `#rrggbb`. */
function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/**
 * The first palette colour no member uses yet; past the palette, a deterministic
 * golden-angle hue rotation at a lightness that stays readable on a dark background.
 */
export function pickColor(existingColors: readonly string[]): string {
  const used = new Set(existingColors.map((c) => c.toLowerCase()));
  const free = MEMBER_PALETTE.find((color) => !used.has(color));
  if (free !== undefined) return free;
  for (let i = 0; ; i += 1) {
    const color = hslToHex((i * 137.508) % 360, 0.68, 0.64);
    if (!used.has(color) || i > 4096) return color;
  }
}

/** The least-used silhouette, ties broken by `AVATAR_SHAPES` order. */
export function pickShape(existingShapes: readonly AvatarShape[]): AvatarShape {
  const counts = new Map<AvatarShape, number>(AVATAR_SHAPES.map((shape) => [shape, 0]));
  for (const shape of existingShapes) counts.set(shape, (counts.get(shape) ?? 0) + 1);
  let best: AvatarShape = AVATAR_SHAPES[0];
  for (const shape of AVATAR_SHAPES) {
    if ((counts.get(shape) ?? 0) < (counts.get(best) ?? 0)) best = shape;
  }
  return best;
}

/* -------------------------------------------------------- sub-agent kinds */

const KIND_HINTS: readonly (readonly [SubAgentKind, RegExp])[] = [
  ['simulation', /\b(simulat|stress|scenario|load[- ]test|chaos|war[- ]?gam)/i],
  ['estimate', /\b(estimat|forecast|cost|budget|sizing|quantif|projection|pricing)/i],
  ['draft', /\b(draft|write|writer|map|mapper|outline|sketch|propos|plan|design)/i],
  ['check', /\b(check|audit|review|verif|validat|assess|inspect|test)/i],
];

/** Best-guess sub-agent kind from its name (first) and task; `check` when nothing matches. */
export function inferSubAgentKind(name: string, task: string): SubAgentKind {
  for (const text of [name, task]) {
    const hit = KIND_HINTS.find(([, pattern]) => pattern.test(text));
    if (hit) return hit[0];
  }
  return 'check';
}

/* ------------------------------------------------------ reference helpers */

/** Resolves a member by id or case-insensitive name. */
export function resolveMember<T extends Pick<CouncilAgent, 'id' | 'name'>>(
  agents: readonly T[],
  ref: string,
) {
  return resolveReference(agents, ref, { id: (a) => a.id, name: (a) => a.name, noun: 'member' });
}

/** Resolves one of a member's own lanes by tag or case-insensitive label. */
export function resolveOwnLane(member: Pick<CouncilAgent, 'name' | 'scope'>, ref: string) {
  return resolveReference(member.scope.in, ref, {
    id: (item) => item.tag,
    name: (item) => item.label,
    noun: 'lane',
    where: `of ${member.name}`,
  });
}

/** Resolves a sub-agent of a member by id or case-insensitive name. */
export function resolveSubAgent(member: Pick<CouncilAgent, 'name' | 'subAgents'>, ref: string) {
  return resolveReference(member.subAgents, ref, {
    id: (s) => s.id,
    name: (s) => s.name,
    noun: 'sub-agent',
    where: `of ${member.name}`,
  });
}

/**
 * Resolves lane references (tags or labels) for one of `member`'s sub-agents into a
 * deduplicated tag list; an empty `refs` list means "all of the member's lanes".
 */
export function resolveSubAgentLanes(
  member: Pick<CouncilAgent, 'name' | 'scope'>,
  refs: readonly string[] | undefined,
  path: readonly (string | number)[],
): { ok: true; tags: ScopeTag[] } | { ok: false; issues: ConfigIssue[] } {
  if (refs === undefined || refs.length === 0) {
    return { ok: true, tags: member.scope.in.map((item) => item.tag) };
  }
  const tags: ScopeTag[] = [];
  const issues: ConfigIssue[] = [];
  refs.forEach((ref, i) => {
    const lane = resolveOwnLane(member, ref);
    if (!lane.ok) issues.push(issueAt([...path, i], lane.message));
    else if (!tags.includes(lane.value.tag)) tags.push(lane.value.tag);
  });
  return issues.length > 0 ? { ok: false, issues } : { ok: true, tags };
}

/**
 * Resolves watch references (tags or labels of *other* members' lanes) into a deduplicated
 * tag list. Watching one of the member's own lanes is reported, not ignored.
 */
export function resolveWatchTags(
  roster: readonly Pick<CouncilAgent, 'id' | 'name' | 'scope'>[],
  memberId: string,
  refs: readonly string[],
  path: readonly (string | number)[],
): { ok: true; tags: ScopeTag[] } | { ok: false; issues: ConfigIssue[] } {
  const self = roster.find((a) => a.id === memberId);
  const lanes = roster
    .filter((a) => a.id !== memberId)
    .flatMap((owner) => owner.scope.in.map((item) => ({ ...item, owner: owner.name })));
  const tags: ScopeTag[] = [];
  const issues: ConfigIssue[] = [];
  refs.forEach((ref, i) => {
    const own = self ? resolveOwnLane(self, ref) : undefined;
    if (own?.ok) {
      issues.push(
        issueAt(
          [...path, i],
          `${self?.name ?? 'A member'} cannot watch its own lane "${own.value.label}"; watches are for other members' lanes.`,
        ),
      );
      return;
    }
    const lane = resolveReference(lanes, ref, {
      id: (item) => item.tag,
      name: (item) => item.label,
      noun: 'lane',
      where: 'of the other members',
      describe: (item) => `${item.label} (${item.tag}, ${item.owner})`,
    });
    if (!lane.ok) issues.push(issueAt([...path, i], lane.message));
    else if (!tags.includes(lane.value.tag)) tags.push(lane.value.tag);
  });
  return issues.length > 0 ? { ok: false, issues } : { ok: true, tags };
}

/* --------------------------------------------------------- member builder */

/** Everything already claimed in a council, so generated values never collide. */
interface Allocator {
  /** Agent and sub-agent ids (the council requires the two sets to be disjoint). */
  readonly ids: Set<string>;
  readonly tags: Set<ScopeTag>;
  readonly colors: string[];
  readonly shapes: AvatarShape[];
  /** Ids given explicitly elsewhere in the same input; generated ids steer clear of them. */
  readonly explicitIds: ReadonlySet<string>;
}

function allocatorFor(
  agents: readonly CouncilAgent[],
  explicitIds: ReadonlySet<string> = new Set(),
): Allocator {
  return {
    explicitIds,
    ids: new Set(agents.flatMap((a) => [a.id, ...a.subAgents.map((s) => s.id)])),
    tags: new Set(agents.flatMap((a) => a.scope.in.map((item) => item.tag))),
    colors: agents.map((a) => a.color),
    shapes: agents.map((a) => a.avatar.shape),
  };
}

/** Internal result of one generation step. */
type Built<T> = { ok: true; value: T } | { ok: false; issues: ConfigIssue[] };

/**
 * Pass 1: identity and lanes. Ids and tags must exist for every member before deferrals
 * and watches (which may point at members declared later in the same input) can resolve.
 */
function draftMember(
  input: NewMemberInput,
  alloc: Allocator,
  path: readonly (string | number)[],
): Built<CouncilAgent> {
  if (input.id !== undefined && (alloc.ids.has(input.id) || RESERVED_AGENT_IDS.has(input.id))) {
    return {
      ok: false,
      issues: [
        issueAt(
          [...path, 'id'],
          RESERVED_AGENT_IDS.has(input.id)
            ? `"${input.id}" is reserved (used by @${input.id} mentions); pick another id.`
            : `The id "${input.id}" is already used by another member or sub-agent.`,
        ),
      ],
    };
  }
  const id =
    input.id ?? slugId(input.name, new Set([...alloc.ids, ...alloc.explicitIds]), 'member');
  alloc.ids.add(id);

  const color = input.color ?? pickColor(alloc.colors);
  alloc.colors.push(color);
  const shape = input.shape ?? pickShape(alloc.shapes);
  alloc.shapes.push(shape);

  const lanes: ScopeItem[] = input.lanes.map((lane) => {
    const tag = laneTag(id, lane.label, alloc.tags);
    alloc.tags.add(tag);
    const signals = normalizeSignals(lane.signals ?? []);
    return {
      tag,
      label: lane.label.trim(),
      signals: signals.length > 0 ? signals : defaultSignals(lane.label),
    };
  });

  return {
    ok: true,
    value: {
      id,
      name: input.name.trim(),
      roleTitle: input.roleTitle.trim(),
      color,
      avatar: { shape },
      scope: { summary: input.scopeSummary.trim(), in: lanes, out: [] },
      watches: [],
      subAgents: [],
    },
  };
}

function generateSubAgent(
  input: NewSubAgentInput,
  member: CouncilAgent,
  alloc: Allocator,
  path: readonly (string | number)[],
): Built<SubAgent> {
  const lanes = resolveSubAgentLanes(member, input.lanes, [...path, 'lanes']);
  if (!lanes.ok) return lanes;
  const id = slugId(input.name, alloc.ids, 'sub-agent');
  alloc.ids.add(id);
  return {
    ok: true,
    value: {
      id,
      name: input.name.trim(),
      task: input.task.trim(),
      kind: input.kind ?? inferSubAgentKind(input.name, input.task),
      scopeTags: lanes.tags,
    },
  };
}

export type BuildSubAgentResult =
  { ok: true; subAgent: SubAgent } | { ok: false; issues: ConfigIssue[] };

/**
 * A valid sub-agent for `member` (which must belong to `council`), with an id unique across
 * all of the council's agent and sub-agent ids. Issue paths are relative to the input.
 */
export function buildSubAgent(
  input: NewSubAgentInput,
  member: CouncilAgent,
  council: CouncilConfig,
): BuildSubAgentResult {
  const built = generateSubAgent(input, member, allocatorFor(council.agents), []);
  return built.ok ? { ok: true, subAgent: built.value } : built;
}

/** Resolves a deferral target and rejects self-deferral. */
export function resolveDeferralTarget(
  roster: readonly Pick<CouncilAgent, 'id' | 'name'>[],
  member: Pick<CouncilAgent, 'id' | 'name'>,
  to: string,
): { ok: true; deferTo: string } | { ok: false; message: string } {
  const target = resolveMember(roster, to);
  if (!target.ok) return target;
  if (target.value.id === member.id) {
    return {
      ok: false,
      message: `${member.name} cannot defer to itself; name the member who owns the topic.`,
    };
  }
  return { ok: true, deferTo: target.value.id };
}

/** Pass 2: sub-agents, deferrals and watches, resolved against the full roster. */
function completeMember(
  input: NewMemberInput,
  draft: CouncilAgent,
  roster: readonly CouncilAgent[],
  alloc: Allocator,
  path: readonly (string | number)[],
): Built<CouncilAgent> {
  const issues: ConfigIssue[] = [];

  const subAgents: SubAgent[] = [];
  input.subAgents.forEach((sub, i) => {
    const built = generateSubAgent(sub, draft, alloc, [...path, 'subAgents', i]);
    if (built.ok) subAgents.push(built.value);
    else issues.push(...built.issues);
  });

  const out: OutOfScopeRule[] = [];
  const topics = new Set<string>();
  (input.deferrals ?? []).forEach((deferral, i) => {
    const topicKey = normalizeName(deferral.topic);
    if (topics.has(topicKey)) {
      issues.push(
        issueAt([...path, 'deferrals', i, 'topic'], `"${deferral.topic}" is listed twice.`),
      );
      return;
    }
    topics.add(topicKey);
    const target = resolveDeferralTarget(roster, draft, deferral.to);
    if (target.ok) out.push({ topic: deferral.topic.trim(), deferTo: target.deferTo });
    else issues.push(issueAt([...path, 'deferrals', i, 'to'], target.message));
  });

  const watches = resolveWatchTags(roster, draft.id, input.watches ?? [], [...path, 'watches']);
  if (!watches.ok) issues.push(...watches.issues);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: {
      ...draft,
      scope: { ...draft.scope, out },
      watches: watches.ok ? watches.tags : [],
      subAgents,
    },
  };
}

function duplicateNameIssue(
  name: string,
  roster: readonly Pick<CouncilAgent, 'id' | 'name'>[],
  path: readonly (string | number)[],
): ConfigIssue | undefined {
  const clash = roster.find((a) => normalizeName(a.name) === normalizeName(name));
  return clash
    ? issueAt(
        path,
        `A member named "${clash.name}" (${clash.id}) already exists; names must be unique.`,
      )
    : undefined;
}

/** Converts schema issues on a single member into issues on the member input's path. */
function memberSchemaIssues(member: CouncilAgent): ConfigIssue[] {
  const result = CouncilAgentSchema.safeParse(member);
  if (result.success) return [];
  return result.error.issues.map((i) => issueAt(i.path.map(String), i.message));
}

export type BuildMemberResult =
  { ok: true; member: CouncilAgent } | { ok: false; issues: ConfigIssue[] };

/**
 * A full, valid council member from lenient input, with every generated value unique
 * against `council` (ids, sub-agent ids, tags; colour and silhouette as distinct as the
 * palette allows). Deferrals and watches resolve against the existing members. Issue paths
 * are relative to the input (`subAgents.1.lanes.0`, `deferrals.0.to`).
 */
export function buildMember(input: NewMemberInput, council: CouncilConfig): BuildMemberResult {
  const nameIssue = duplicateNameIssue(input.name, council.agents, ['name']);
  if (nameIssue) return { ok: false, issues: [nameIssue] };

  const alloc = allocatorFor(council.agents);
  const draft = draftMember(input, alloc, []);
  if (!draft.ok) return draft;
  const built = completeMember(input, draft.value, [...council.agents, draft.value], alloc, []);
  if (!built.ok) return built;

  const issues = memberSchemaIssues(built.value);
  return issues.length > 0 ? { ok: false, issues } : { ok: true, member: built.value };
}

/**
 * "Launch Review: a council of 3 members — Legal, Finance and Ops." — bounded to the
 * description limit. A council whose description still equals this text for its current
 * name and roster gets it regenerated when edits change either (see `applyCouncilEdits`).
 */
export function defaultCouncilDescription(
  name: string,
  members: readonly { readonly name: string }[],
): string {
  const roster = listForHumans(
    members.map((m) => m.name.trim()),
    8,
  );
  const text = `${name.trim()}: a council of ${members.length} members — ${roster}.`;
  return text.length <= MAX_DESCRIPTION_LENGTH
    ? text
    : `${text.slice(0, MAX_DESCRIPTION_LENGTH - 1)}…`;
}

export type BuildCouncilResult =
  { ok: true; council: CouncilConfig } | { ok: false; issues: ConfigIssue[] };

/**
 * A full, validated council from lenient input. Deferrals and watches may reference any
 * member declared in the same input (by id or name). Issue paths point into the input
 * (`members.2.deferrals.0.to`); a final `parseCouncilConfig` guards the result, and its
 * issues (should any slip through) use config paths (`agents.2…`).
 */
export function buildCouncil(input: NewCouncilInput): BuildCouncilResult {
  const issues: ConfigIssue[] = [];
  const firstByName = new Map<string, number>();
  input.members.forEach((member, i) => {
    const key = normalizeName(member.name);
    const first = firstByName.get(key);
    if (first === undefined) firstByName.set(key, i);
    else {
      issues.push(
        issueAt(
          ['members', i, 'name'],
          `"${member.name}" is the same name as member ${first + 1}; names must be unique.`,
        ),
      );
    }
  });
  if (issues.length > 0) return { ok: false, issues };

  const explicitIds = new Set(input.members.flatMap((m) => (m.id === undefined ? [] : [m.id])));
  const alloc = allocatorFor([], explicitIds);
  const drafts: CouncilAgent[] = [];
  input.members.forEach((member, i) => {
    const draft = draftMember(member, alloc, ['members', i]);
    if (draft.ok) drafts.push(draft.value);
    else issues.push(...draft.issues);
  });
  if (issues.length > 0) return { ok: false, issues };

  const agents: CouncilAgent[] = [];
  input.members.forEach((member, i) => {
    const draft = drafts[i];
    if (draft === undefined) return;
    const built = completeMember(member, draft, drafts, alloc, ['members', i]);
    if (built.ok) agents.push(built.value);
    else issues.push(...built.issues);
  });
  if (issues.length > 0) return { ok: false, issues };

  return parseCouncilConfig({
    schemaVersion: COUNCIL_SCHEMA_VERSION,
    id: input.id ?? slugId(input.name, new Set(), 'council'),
    name: input.name.trim(),
    description: input.description?.trim() ?? defaultCouncilDescription(input.name, agents),
    agents,
  });
}
