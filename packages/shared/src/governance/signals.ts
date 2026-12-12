import type { CouncilIndex } from '../schema/council-index.js';
import type { AgentId, ScopeTag } from '../schema/ids.js';

const patternCache = new Map<string, RegExp>();

/**
 * Whole-word, case-insensitive matcher for a signal keyword. Allows a plural suffix
 * ("service" matches "services") and treats any run of whitespace as one space.
 */
function signalPattern(signal: string): RegExp {
  let re = patternCache.get(signal);
  if (!re) {
    const body = signal
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s+');
    re = new RegExp(`(?<![\\p{L}\\p{N}])${body}(?:s|es)?(?![\\p{L}\\p{N}])`, 'iu');
    patternCache.set(signal, re);
  }
  return re;
}

/** Distinct signals that occur in `text`, in the order they are listed. */
export function matchSignals(text: string, signals: readonly string[]): string[] {
  const hits: string[] = [];
  for (const signal of signals) {
    if (!hits.includes(signal) && signalPattern(signal).test(text)) hits.push(signal);
  }
  return hits;
}

export interface ScopeMatch {
  readonly tag: ScopeTag;
  readonly ownerAgentId: AgentId;
  readonly hits: readonly string[];
}

/**
 * Scope items whose signals occur in `text`, strongest first (most distinct hits, then
 * council order). Used for deferral routing, domain pings and the mock engine.
 */
export function rankScopeMatches(
  index: CouncilIndex,
  text: string,
  options: { onlyAgents?: readonly AgentId[]; excludeAgents?: readonly AgentId[] } = {},
): ScopeMatch[] {
  const matches: (ScopeMatch & { order: number })[] = [];
  let order = 0;
  for (const agent of index.council.agents) {
    if (options.onlyAgents && !options.onlyAgents.includes(agent.id)) continue;
    if (options.excludeAgents?.includes(agent.id)) continue;
    for (const item of agent.scope.in) {
      const hits = matchSignals(text, item.signals);
      if (hits.length > 0) matches.push({ tag: item.tag, ownerAgentId: agent.id, hits, order });
      order += 1;
    }
  }
  return matches
    .sort((a, b) => b.hits.length - a.hits.length || a.order - b.order)
    .map(({ tag, ownerAgentId, hits }) => ({ tag, ownerAgentId, hits }));
}
