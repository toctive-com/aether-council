import type { CouncilIndex } from '../schema/council-index.js';
import type { AgentId } from '../schema/ids.js';
import { matchSignals, rankScopeMatches } from './signals.js';

/**
 * Canonical wording for a deferral, shown verbatim in transcripts and exports. With a
 * topic: "Outside my scope — deferring to Economics & Unit Cost on resource budget."
 */
export function formatDeferralLine(targetName: string, topic?: string): string {
  const about = topic?.trim() ? ` on ${lowerFirst(topic.trim().replace(/[.!?]+$/, ''))}` : '';
  return `Outside my scope — deferring to ${targetName}${about}.`;
}

/** Lower-cases a leading capital unless the first word is an acronym ("MFA rollout"). */
function lowerFirst(text: string): string {
  const first = text.split(/\s/)[0] ?? '';
  return /^[A-Z][a-z]/.test(first) ? text[0]!.toLowerCase() + text.slice(1) : text;
}

export type DeferralRoute =
  | { readonly toAgentId: AgentId; readonly via: 'out_of_scope_rule'; readonly ruleTopic: string }
  | {
      readonly toAgentId: AgentId;
      readonly via: 'signals';
      readonly matchedSignals: readonly string[];
    };

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'the',
  'of',
  'for',
  'to',
  'in',
  'on',
  'or',
  'with',
  'what',
  'how',
  'whether',
  'which',
  'who',
  'is',
  'are',
  'be',
  'this',
  'that',
  'it',
  'its',
  'by',
  'at',
  'from',
  'about',
]);

function topicWords(topic: string): string[] {
  return topic
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

/**
 * Decides who an agent should defer a topic to. Order of evidence:
 * 1. the agent's own out-of-scope rules (best keyword overlap with the rule topic);
 * 2. the other agents' scope signals.
 * Returns null when nothing in the council clearly owns the topic.
 */
export function resolveDeferral(
  index: CouncilIndex,
  fromAgentId: AgentId,
  topic: string,
): DeferralRoute | null {
  const agent = index.agent(fromAgentId);
  if (!agent) return null;

  let bestRule: { topic: string; deferTo: AgentId; score: number } | null = null;
  for (const rule of agent.scope.out) {
    const score = matchSignals(topic, topicWords(rule.topic)).length;
    if (score > 0 && (bestRule === null || score > bestRule.score)) {
      bestRule = { topic: rule.topic, deferTo: rule.deferTo, score };
    }
  }
  if (bestRule) {
    return { toAgentId: bestRule.deferTo, via: 'out_of_scope_rule', ruleTopic: bestRule.topic };
  }

  const [top] = rankScopeMatches(index, topic, { excludeAgents: [fromAgentId] });
  return top ? { toAgentId: top.ownerAgentId, via: 'signals', matchedSignals: top.hits } : null;
}
