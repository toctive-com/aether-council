import { MAX_SOURCE_TEXT, SOURCE_ID_PATTERN, normalizeUrl, type SourceView } from '@aether/shared';
import type { AgentDraft, DraftClaim } from '../agents/scope-guardrail.js';
import type { FoundPage } from '../engine/types.js';

/*
 * Pages a web search found become sources only when they are presented: ids are handed out
 * in event order, and a page already in the session (a link the user sent, or one this
 * member's search found before) keeps the id it has. Until then a draft cites a found page
 * by its normalised URL.
 */

const MAX_TITLE = 300;

/** Found pages by normalised URL; pages whose URL is not a public http(s) URL are dropped. */
export function pagesByUrl(pages: readonly FoundPage[] | undefined): Map<string, FoundPage> {
  const byUrl = new Map<string, FoundPage>();
  for (const page of pages ?? []) {
    const url = normalizeUrl(page.url);
    if (url && !byUrl.has(url)) byUrl.set(url, page);
  }
  return byUrl;
}

/** The read source among `visible` with this normalised URL. */
export function knownSource(visible: readonly SourceView[], url: string): SourceView | undefined {
  return visible.find((s) => s.status === 'read' && s.url === url);
}

/**
 * Rewrites each claim's source citations so the guardrail can check them: a URL of a source
 * the member can see becomes that source's id; a URL of a page its search just found becomes
 * the normalised URL. Anything else is left as written, for the guardrail to reject.
 */
export function resolveSourceRefs(
  draft: AgentDraft,
  visible: readonly SourceView[],
  found: ReadonlyMap<string, FoundPage>,
): AgentDraft {
  const resolve = (ref: string): string => {
    const trimmed = ref.trim();
    if (SOURCE_ID_PATTERN.test(trimmed)) return trimmed;
    const url = normalizeUrl(trimmed);
    if (!url) return trimmed;
    return knownSource(visible, url)?.sourceId ?? (found.has(url) ? url : trimmed);
  };
  const claims = draft.claims.map((claim): DraftClaim => {
    if (!claim.citationsToSources?.length) return claim;
    return { ...claim, citationsToSources: [...new Set(claim.citationsToSources.map(resolve))] };
  });
  return { ...draft, claims };
}

/** The `source:added` fields of a found page (everything but id and finder). */
export function foundPageSource(url: string, page: FoundPage) {
  return {
    url,
    title: clip(page.title.trim(), MAX_TITLE),
    text: clip(page.content.trim(), MAX_SOURCE_TEXT),
    origin: 'search' as const,
    status: 'read' as const,
    messageId: null,
  };
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
