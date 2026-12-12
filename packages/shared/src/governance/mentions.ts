import type { CouncilAgent } from '../schema/council.js';
import type { CouncilIndex } from '../schema/council-index.js';
import type { AgentId } from '../schema/ids.js';

export const MENTION_ALL = 'all';
/** An agent id, or `MENTION_ALL` for `@all`. Agent ids are plain strings, so this is one too. */
export type Mention = string;

export interface MentionSpan {
  /** Offset of the `@` in the source text. */
  readonly start: number;
  /** Offset just past the mention handle. */
  readonly end: number;
  readonly mention: Mention;
}

export interface ParsedMentions {
  /** Distinct resolved mentions in order of first appearance. */
  readonly mentions: readonly Mention[];
  readonly spans: readonly MentionSpan[];
  /** Handles that look like mentions but match no agent, e.g. `@legal`. */
  readonly unresolved: readonly string[];
}

/** "Devil's Advocate" → "devils-advocate"; "Architecture & Systems" → "architecture-systems". */
export function toHandle(label: string): string {
  return label
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Every handle that addresses an agent: its id, name, role title and the name's first word. */
export function agentHandles(agent: CouncilAgent): string[] {
  const handles = [agent.id, toHandle(agent.name), toHandle(agent.roleTitle)];
  const firstWord = toHandle(agent.name).split('-')[0];
  if (firstWord && firstWord.length >= 3) handles.push(firstWord);
  return [...new Set(handles.filter((h) => h.length > 0))];
}

/**
 * Builds a handle → mention table. `@all` and agent ids always resolve. Secondary handles
 * (name, role title, first word) resolve only when exactly one agent claims them and they
 * do not shadow an id, so a mention never resolves ambiguously.
 */
function handleTable(index: CouncilIndex): Map<string, Mention> {
  const resolved = new Map<string, Mention>();
  for (const id of index.agentIds) resolved.set(id, id);
  resolved.set(MENTION_ALL, MENTION_ALL);

  const secondary = new Map<string, AgentId | null>();
  for (const agent of index.council.agents) {
    for (const handle of agentHandles(agent)) {
      if (resolved.has(handle)) continue;
      const existing = secondary.get(handle);
      secondary.set(handle, existing === undefined || existing === agent.id ? agent.id : null);
    }
  }
  for (const [handle, id] of secondary) if (id !== null) resolved.set(handle, id);
  return resolved;
}

// `@` must start the text or follow a non-word character, so e-mail addresses never match.
const MENTION_RE = /(?<![\p{L}\p{N}_@])@([a-z0-9][a-z0-9-]*[a-z0-9]|[a-z0-9])/giu;

/** Finds `@all` and `@agent` mentions; the longest known handle wins (`@product-lead` over `@product`). */
export function parseMentions(index: CouncilIndex, text: string): ParsedMentions {
  const table = handleTable(index);
  const mentions: Mention[] = [];
  const spans: MentionSpan[] = [];
  const unresolved: string[] = [];

  for (const match of text.matchAll(MENTION_RE)) {
    const raw = match[1]!.toLowerCase();
    const start = match.index;
    // Try the full handle, then shorter hyphen-prefixes, so "@security's" or "@product-please" still resolve.
    const parts = raw.split('-');
    let found: { mention: Mention; length: number } | null = null;
    for (let n = parts.length; n >= 1 && !found; n -= 1) {
      const candidate = parts.slice(0, n).join('-');
      const mention = table.get(candidate);
      if (mention !== undefined) found = { mention, length: candidate.length };
    }
    if (!found) {
      if (!unresolved.includes(raw)) unresolved.push(raw);
      continue;
    }
    spans.push({ start, end: start + 1 + found.length, mention: found.mention });
    if (!mentions.includes(found.mention)) mentions.push(found.mention);
  }
  return { mentions, spans, unresolved };
}

export interface MentionSuggestion {
  readonly mention: Mention;
  readonly handle: string;
  readonly label: string;
}

/** Autocomplete for the composer: agents whose handles start with `partial` (without the `@`). */
export function suggestMentions(index: CouncilIndex, partial: string): MentionSuggestion[] {
  const query = partial.toLowerCase();
  const out: MentionSuggestion[] = [];
  if (MENTION_ALL.startsWith(query)) {
    out.push({ mention: MENTION_ALL, handle: MENTION_ALL, label: 'Entire council' });
  }
  for (const agent of index.council.agents) {
    const handle = agentHandles(agent).find((h) => h.startsWith(query));
    if (handle !== undefined) out.push({ mention: agent.id, handle: agent.id, label: agent.name });
  }
  return out;
}
