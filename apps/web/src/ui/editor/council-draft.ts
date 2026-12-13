import {
  AVATAR_SHAPES,
  COUNCIL_SCHEMA_VERSION,
  MAX_SUB_AGENTS,
  type CouncilConfig,
  type WebSearchMode,
  type CouncilConfigInput,
} from '@aether/shared';

/**
 * The council being edited. It has the config's shape but may be invalid at any moment;
 * `parseCouncilConfig(normaliseDraft(draft))` says what is wrong and where.
 */
export type CouncilDraft = CouncilConfigInput;
export type AgentDraft = CouncilDraft['agents'][number];
export type SubAgentDraft = AgentDraft['subAgents'][number];
type Path = readonly (string | number)[];

const AGENT_COLORS = [
  '#4f7cff',
  '#2fbf8f',
  '#f0a43a',
  '#b07cff',
  '#ff5d6c',
  '#9aa6b8',
  '#3cc4d8',
  '#e86fb4',
];

/** Immutable set at `path`; arrays stay arrays. */
export function setAt<T>(root: T, path: Path, value: unknown): T {
  if (path.length === 0) return value as T;
  const [key, ...rest] = path;
  const container = root as unknown as Record<string | number, unknown> | unknown[];
  const child = (container as Record<string | number, unknown>)[key!];
  const next = setAt(child, rest, value);
  if (Array.isArray(container)) {
    const copy = [...container];
    copy[key as number] = next;
    return copy as T;
  }
  return { ...container, [key!]: next } as T;
}

/** Applies `fn` to the agent at `index`. */
const mapAgent = (draft: CouncilDraft, index: number, fn: (a: AgentDraft) => AgentDraft) => ({
  ...draft,
  agents: draft.agents.map((a, i) => (i === index ? fn(a) : a)),
});

function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

const allSubAgentIds = (draft: CouncilDraft) =>
  new Set(draft.agents.flatMap((a) => a.subAgents.map((s) => s.id)));
const allTags = (draft: CouncilDraft) =>
  new Set(draft.agents.flatMap((a) => a.scope.in.map((s) => s.tag)));

function subAgent(id: string, tag: string, n: number): SubAgentDraft {
  return {
    id,
    name: `Analyst ${n}`,
    task: 'Check the proposal against this lane and report the biggest risk.',
    kind: 'check',
    scopeTags: [tag],
  };
}

/** A complete, valid member that fits next to the existing ones. */
export function newAgent(draft: CouncilDraft): AgentDraft {
  const ids = new Set(draft.agents.map((a) => a.id));
  const n = draft.agents.length + 1;
  const id = uniqueSlug(`member-${n}`, ids);
  const tags = allTags(draft);
  let domain = `m${n}`;
  for (let k = n; tags.has(`${domain}.main`); k += 1) domain = `m${k + 1}`;
  const tag = `${domain}.main`;
  const subIds = allSubAgentIds(draft);
  const s1 = uniqueSlug(`${id}-analyst`, subIds);
  const s2 = uniqueSlug(`${id}-analyst`, new Set([...subIds, s1]));
  return {
    id,
    name: `Member ${n}`,
    roleTitle: 'Specialist',
    color: AGENT_COLORS[(n - 1) % AGENT_COLORS.length]!,
    avatar: { shape: AVATAR_SHAPES[(n - 1) % AVATAR_SHAPES.length]! },
    scope: {
      summary: 'What this member is responsible for, in one sentence.',
      in: [{ tag, label: 'Main concern', signals: ['keyword'] }],
      out: [],
    },
    watches: [],
    subAgents: [subAgent(s1, tag, 1), subAgent(s2, tag, 2)],
  };
}

/** Starting point for a brand-new council: two valid members. */
export function blankCouncil(): CouncilDraft {
  const base: CouncilDraft = {
    schemaVersion: COUNCIL_SCHEMA_VERSION,
    id: 'my-council',
    name: 'My Council',
    description: 'What this council reviews, and how its members split the work.',
    agents: [],
  };
  const first = addAgent(base);
  return addAgent(first);
}

export function addAgent(draft: CouncilDraft): CouncilDraft {
  return { ...draft, agents: [...draft.agents, newAgent(draft)] };
}

/** Removes a member and every reference to it: deferrals to it and watches on its tags. */
export function removeAgent(draft: CouncilDraft, index: number): CouncilDraft {
  const gone = draft.agents[index];
  if (!gone) return draft;
  const goneTags = new Set(gone.scope.in.map((s) => s.tag));
  return {
    ...draft,
    agents: draft.agents
      .filter((_, i) => i !== index)
      .map((a) => ({
        ...a,
        scope: { ...a.scope, out: a.scope.out.filter((r) => r.deferTo !== gone.id) },
        watches: a.watches.filter((t) => !goneTags.has(t)),
      })),
  };
}

/** Changes a member's id and repoints deferrals that named the old one. */
export function renameAgent(draft: CouncilDraft, index: number, nextId: string): CouncilDraft {
  const prevId = draft.agents[index]?.id;
  if (prevId === undefined) return draft;
  return {
    ...draft,
    agents: draft.agents.map((a, i) => ({
      ...a,
      id: i === index ? nextId : a.id,
      scope: {
        ...a.scope,
        out: a.scope.out.map((r) => (r.deferTo === prevId ? { ...r, deferTo: nextId } : r)),
      },
    })),
  };
}

/** Changes a scope tag and follows it into the member's sub-agents and others' watches. */
export function renameTag(
  draft: CouncilDraft,
  agentIndex: number,
  itemIndex: number,
  nextTag: string,
): CouncilDraft {
  const prev = draft.agents[agentIndex]?.scope.in[itemIndex]?.tag;
  if (prev === undefined) return draft;
  const swap = (t: string) => (t === prev ? nextTag : t);
  return {
    ...draft,
    agents: draft.agents.map((a, i) =>
      i === agentIndex
        ? {
            ...a,
            scope: {
              ...a.scope,
              in: a.scope.in.map((s, k) => (k === itemIndex ? { ...s, tag: nextTag } : s)),
            },
            subAgents: a.subAgents.map((s) => ({ ...s, scopeTags: s.scopeTags.map(swap) })),
          }
        : { ...a, watches: a.watches.map(swap) },
    ),
  };
}

export function addScopeItem(draft: CouncilDraft, agentIndex: number): CouncilDraft {
  const agent = draft.agents[agentIndex];
  if (!agent) return draft;
  const domain = agent.scope.in[0]?.tag.split('.')[0] || 'new';
  const tag = uniqueSlugTag(domain, allTags(draft));
  return mapAgent(draft, agentIndex, (a) => ({
    ...a,
    scope: { ...a.scope, in: [...a.scope.in, { tag, label: 'New concern', signals: ['keyword'] }] },
  }));
}

function uniqueSlugTag(domain: string, taken: ReadonlySet<string>): string {
  for (let n = 1; ; n += 1) {
    const tag = `${domain}.item${n}`;
    if (!taken.has(tag)) return tag;
  }
}

/** Removes an in-scope item, and its tag from the member's sub-agents and others' watches. */
export function removeScopeItem(
  draft: CouncilDraft,
  agentIndex: number,
  itemIndex: number,
): CouncilDraft {
  const tag = draft.agents[agentIndex]?.scope.in[itemIndex]?.tag;
  if (tag === undefined) return draft;
  return {
    ...draft,
    agents: draft.agents.map((a, i) =>
      i === agentIndex
        ? {
            ...a,
            scope: { ...a.scope, in: a.scope.in.filter((_, k) => k !== itemIndex) },
            subAgents: a.subAgents.map((s) => ({
              ...s,
              scopeTags: s.scopeTags.filter((t) => t !== tag),
            })),
          }
        : { ...a, watches: a.watches.filter((t) => t !== tag) },
    ),
  };
}

export function addOutRule(draft: CouncilDraft, agentIndex: number): CouncilDraft {
  const agent = draft.agents[agentIndex];
  const other = draft.agents.find((_, i) => i !== agentIndex);
  if (!agent || !other) return draft;
  return mapAgent(draft, agentIndex, (a) => ({
    ...a,
    scope: {
      ...a.scope,
      out: [...a.scope.out, { topic: 'A topic outside this lane', deferTo: other.id }],
    },
  }));
}

export function removeOutRule(draft: CouncilDraft, agentIndex: number, ruleIndex: number) {
  return mapAgent(draft, agentIndex, (a) => ({
    ...a,
    scope: { ...a.scope, out: a.scope.out.filter((_, k) => k !== ruleIndex) },
  }));
}

export function toggleWatch(draft: CouncilDraft, agentIndex: number, tag: string): CouncilDraft {
  return mapAgent(draft, agentIndex, (a) => ({
    ...a,
    watches: a.watches.includes(tag) ? a.watches.filter((t) => t !== tag) : [...a.watches, tag],
  }));
}

/** Adds a sub-agent (up to the maximum) covering the member's first tag. */
export function addSubAgent(draft: CouncilDraft, agentIndex: number): CouncilDraft {
  const agent = draft.agents[agentIndex];
  if (!agent || agent.subAgents.length >= MAX_SUB_AGENTS) return draft;
  const id = uniqueSlug(`${agent.id}-analyst`, allSubAgentIds(draft));
  const sub = subAgent(id, agent.scope.in[0]?.tag ?? '', agent.subAgents.length + 1);
  return mapAgent(draft, agentIndex, (a) => ({ ...a, subAgents: [...a.subAgents, sub] }));
}

export function removeSubAgent(draft: CouncilDraft, agentIndex: number, subIndex: number) {
  return mapAgent(draft, agentIndex, (a) => ({
    ...a,
    subAgents: a.subAgents.filter((_, k) => k !== subIndex),
  }));
}

export function toggleSubAgentTag(
  draft: CouncilDraft,
  agentIndex: number,
  subIndex: number,
  tag: string,
): CouncilDraft {
  return mapAgent(draft, agentIndex, (a) => ({
    ...a,
    subAgents: a.subAgents.map((s, k) =>
      k !== subIndex
        ? s
        : {
            ...s,
            scopeTags: s.scopeTags.includes(tag)
              ? s.scopeTags.filter((t) => t !== tag)
              : [...s.scopeTags, tag],
          },
    ),
  }));
}

/** A built-in or saved council as the start of a new one, under a fresh id. */
export function copyOfCouncil(config: CouncilConfig, takenIds: ReadonlySet<string>): CouncilDraft {
  return {
    ...structuredClone(config),
    id: uniqueSlug(`${config.id}-copy`, takenIds),
    name: `${config.name} (copy)`.slice(0, 80),
  };
}

/**
 * Cleans what the form keeps raw while typing: signal lists are edited as comma-separated
 * text, so blank entries are dropped and the rest trimmed and lowercased.
 */
export function normaliseDraft(draft: CouncilDraft): CouncilDraft {
  return {
    ...draft,
    agents: draft.agents.map((a) => ({
      ...a,
      scope: {
        ...a.scope,
        in: a.scope.in.map((s) => ({
          ...s,
          signals: s.signals.map((x) => x.trim().toLowerCase()).filter((x) => x.length > 0),
        })),
      },
    })),
  };
}

/** Sets or (with null) clears a key, so an unset model is absent rather than null. */
function withOptional<T extends object, K extends keyof T>(obj: T, key: K, value: T[K] | null): T {
  if (value !== null) return { ...obj, [key]: value };
  const copy = { ...obj };
  delete copy[key];
  return copy;
}

/** The council-wide model for members or sub-agents; null inherits the account default. */
export function setCouncilModel(
  draft: CouncilDraft,
  role: 'member' | 'subAgent',
  model: string | null,
): CouncilDraft {
  const models = withOptional(draft.models ?? {}, role, model);
  return Object.keys(models).length > 0
    ? { ...draft, models }
    : withOptional(draft, 'models', null);
}

/** A member's own model; null inherits the council's. */
export function setAgentModel(draft: CouncilDraft, agentIndex: number, model: string | null) {
  return mapAgent(draft, agentIndex, (a) => withOptional(a, 'model', model));
}

/** A sub-agent's own model; null inherits the council's. */
export function setSubAgentModel(
  draft: CouncilDraft,
  agentIndex: number,
  subIndex: number,
  model: string | null,
): CouncilDraft {
  return mapAgent(draft, agentIndex, (a) => ({
    ...a,
    subAgents: a.subAgents.map((s, k) => (k === subIndex ? withOptional(s, 'model', model) : s)),
  }));
}

/** Who searches the web in sessions; `off` drops the setting, so such councils keep none. */
export function setWebSearch(draft: CouncilDraft, search: WebSearchMode): CouncilDraft {
  return search === 'off'
    ? withOptional(draft, 'web', null)
    : { ...draft, web: { ...draft.web, search } };
}

type HeadDraft = NonNullable<CouncilDraft['head']>;

/**
 * Sets or (with null or '') clears one of the Head of Council's fields. A Head left with
 * nothing customised is dropped entirely, so such councils keep no empty `head` block.
 */
function setHeadField<K extends keyof HeadDraft>(
  draft: CouncilDraft,
  key: K,
  value: HeadDraft[K] | null,
): CouncilDraft {
  const head = withOptional(draft.head ?? {}, key, value === '' ? null : value);
  return Object.keys(head).length > 0 ? { ...draft, head } : withOptional(draft, 'head', null);
}

/** The Head's display name; empty or null falls back to DEFAULT_HEAD_NAME. */
export const setHeadName = (draft: CouncilDraft, name: string | null) =>
  setHeadField(draft, 'name', name);

/** Extra guidance for how the Head runs this council; empty or null removes it. */
export const setHeadInstructions = (draft: CouncilDraft, text: string | null) =>
  setHeadField(draft, 'instructions', text);

/** The Head's own model; null inherits the members' model. */
export const setHeadModel = (draft: CouncilDraft, model: string | null) =>
  setHeadField(draft, 'model', model);
