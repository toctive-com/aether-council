import type { MessageId, SourceId } from '@aether/shared';

export type TextPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'citation'; readonly messageId: MessageId }
  | { readonly kind: 'source'; readonly sourceId: SourceId };

/**
 * Splits a Head reply into text and inline citations: "[msg-12]" (also "[msg-12, src-3]")
 * becomes citation parts the panel can link to the transcript, or to the page a source is.
 */
export function splitCitations(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const pattern = /\[((?:msg|src)-\d+(?:\s*,\s*(?:msg|src)-\d+)*)\]/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    if (start > last) parts.push({ kind: 'text', text: text.slice(last, start) });
    for (const raw of match[1]!.split(',')) {
      const id = raw.trim();
      parts.push(
        id.startsWith('src-')
          ? { kind: 'source', sourceId: id }
          : { kind: 'citation', messageId: id },
      );
    }
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  return parts;
}

/** One-click questions; each is also a request the demo Head understands. */
export const HEAD_QUICK_PROMPTS = ['Summarise so far', 'Who disagrees?', "What's unresolved?"];
