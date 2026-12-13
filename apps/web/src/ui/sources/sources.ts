import {
  MAX_LINKS_PER_MESSAGE,
  extractLinks,
  type CouncilIndex,
  type SourceId,
  type SourceView,
} from '@aether/shared';

/** Sources by id, for chips that only know an id. */
export type SourceLookup = ReadonlyMap<SourceId, SourceView>;

export const sourceLookup = (sources: readonly SourceView[]): SourceLookup =>
  new Map(sources.map((s) => [s.sourceId, s]));

/** The DOM id of a source's row in the Sources panel. */
export const sourceAnchor = (id: SourceId) => `source-${id}`;

/** What a source is called: its title, else its address without the scheme. */
export const sourceName = (source: SourceView) =>
  source.title || source.url.replace(/^https?:\/\/(www\.)?/u, '').replace(/\/$/u, '');

/** Where a source came from, in words: "Link you sent", "Found by Security's Threat Modeler". */
export function sourceOrigin(source: SourceView, index: CouncilIndex): string {
  if (source.foundBy === null)
    return source.messageId === null ? 'Link in your prompt' : 'Link you sent';
  const member = index.agent(source.foundBy.councilAgentId)?.name ?? source.foundBy.councilAgentId;
  if (source.foundBy.subAgentId === null) return `Found by ${member}`;
  const sub = index.subAgent(source.foundBy.subAgentId)?.name ?? source.foundBy.subAgentId;
  return `Found by ${member}’s ${sub}`;
}

/**
 * What happens to the links in a message about to be sent: `readsLinks` is whether this
 * session reads links at all (sessions started by a signed-in user). Null when there are none.
 */
export function linkHint(text: string, readsLinks: boolean): string | null {
  const count = extractLinks(text).length;
  if (count === 0) return null;
  if (!readsLinks) return 'Links are read only in sessions you start while signed in.';
  if (count > MAX_LINKS_PER_MESSAGE)
    return `The first ${MAX_LINKS_PER_MESSAGE} of these ${count} links will be read and shared with the council.`;
  return count === 1
    ? 'The page behind this link will be read and shared with the council.'
    : `The pages behind these ${count} links will be read and shared with the council.`;
}
