import type { AgentId, SourceId } from '../schema/ids.js';
import type { SessionView, SourceView } from '../reducer/session-view.js';
import { MAX_SOURCE_URL } from '../events/protocol.js';

/**
 * The parts of the WHATWG URL class used here. Every runtime this package runs in (browsers,
 * Node) has it, but the package builds without DOM or Node types (`types: []`) so that it stays
 * environment-neutral; a global declaration would clash with the DOM lib in the web app.
 */
interface WhatwgUrl {
  readonly protocol: string;
  readonly username: string;
  readonly password: string;
  readonly hostname: string;
  hash: string;
  toString(): string;
}
const WhatwgUrl = (globalThis as unknown as { URL: new (input: string) => WhatwgUrl }).URL;

/** Links read from one message; more are ignored (the user is told). */
export const MAX_LINKS_PER_MESSAGE = 5;
/** Links read over a whole session. */
export const MAX_LINKS_PER_SESSION = 20;

/** http(s) URLs in running text. Stops at whitespace, quotes and angle brackets. */
const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/giu;
/** Punctuation that ends a sentence rather than the URL ("see https://x.com/a."). */
const TRAILING = /[.,;:!?…]+$/u;

/**
 * The distinct http(s) links in `text`, in order, normalised (see normalizeUrl). A closing
 * bracket is kept only when the URL also opened one, so "(see https://x.com/a)" works and
 * Wikipedia-style "/Foo_(bar)" links survive.
 */
export function extractLinks(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(URL_PATTERN)) {
    let raw = match[0].replace(TRAILING, '');
    for (const [open, close] of [
      ['(', ')'],
      ['[', ']'],
      ['{', '}'],
    ] as const) {
      while (raw.endsWith(close) && count(raw, close) > count(raw, open)) {
        raw = raw.slice(0, -1).replace(TRAILING, '');
      }
    }
    const url = normalizeUrl(raw);
    if (url !== null) seen.add(url);
  }
  return [...seen];
}

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

/**
 * The canonical form used to compare links: a valid http(s) URL without credentials or a
 * fragment, at most MAX_SOURCE_URL long. Returns null for anything else.
 */
export function normalizeUrl(raw: string): string | null {
  let url: WhatwgUrl;
  try {
    url = new WhatwgUrl(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.hostname === '') return null;
  url.hash = '';
  // Normalising can lengthen a URL (percent-encoding), so the cap applies to the result.
  const normalized = url.toString();
  return normalized.length <= MAX_SOURCE_URL ? normalized : null;
}

/**
 * Whether a member may see and cite a source: links the user sent are shared with the whole
 * council; pages found by a web search belong to the member whose squad (or who) found them.
 */
export function canSeeSource(source: SourceView, agentId: AgentId): boolean {
  return source.foundBy === null || source.foundBy.councilAgentId === agentId;
}

/** Sources a member may cite, in arrival order. Failed reads are listed (with no text). */
export function sourcesVisibleTo(view: SessionView, agentId: AgentId): SourceView[] {
  return view.sources.filter((s) => canSeeSource(s, agentId));
}

export function selectSource(view: SessionView, sourceId: SourceId): SourceView | undefined {
  return view.sources.find((s) => s.sourceId === sourceId);
}

/** "nodejs.org" from "https://www.nodejs.org/en/…" (the label sources show). */
export function sourceDomain(url: string): string {
  try {
    return new WhatwgUrl(url).hostname.replace(/^www\./u, '');
  } catch {
    return url;
  }
}
