import { MENTION_ALL, parseMentions, type AgentId, type CouncilIndex } from '@aether/shared';

export interface MentionQuery {
  /** Offset of the `@` that starts the mention being typed. */
  start: number;
  /** What follows the `@` up to the caret (may be empty). */
  query: string;
}

/**
 * The mention the user is typing at `caret`, if any: an `@` at the start of the text or
 * after whitespace / an opening bracket, followed by handle characters up to the caret.
 */
export function activeMentionQuery(text: string, caret: number): MentionQuery | null {
  const before = text.slice(0, caret);
  const match = /(?:^|[\s([{"'])@([a-z0-9-]*)$/i.exec(before);
  if (!match) return null;
  return { start: caret - match[1]!.length - 1, query: match[1]! };
}

/** Replaces the mention being typed with `@handle ` and returns the new text and caret. */
export function applyMention(
  text: string,
  query: MentionQuery,
  caret: number,
  handle: string,
): { text: string; caret: number } {
  const after = text.slice(caret).replace(/^[a-z0-9-]*/i, '');
  const insert = `@${handle}${after.startsWith(' ') ? '' : ' '}`;
  return {
    text: text.slice(0, query.start) + insert + after,
    caret: query.start + insert.length,
  };
}

/**
 * Who will answer a message, mirroring the orchestrator: the member in the spotlight first,
 * then `@mentioned` members (`@all` = everyone); with neither, the whole council answers.
 */
export function previewResponders(
  index: CouncilIndex,
  spotlightAgentId: AgentId | null,
  text: string,
): { responders: AgentId[]; unresolved: readonly string[] } {
  const { mentions, unresolved } = parseMentions(index, text);
  const mentioned = mentions.includes(MENTION_ALL) ? index.agentIds : mentions;
  let responders = [...new Set([...(spotlightAgentId ? [spotlightAgentId] : []), ...mentioned])];
  if (responders.length === 0) responders = [...index.agentIds];
  return { responders, unresolved };
}
