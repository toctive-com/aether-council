import type { MessageId } from '@aether/shared';

export type TextPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'citation'; readonly messageId: MessageId };

/**
 * Splits a Head reply into text and inline citations: "[msg-12]" (also "[msg-12, msg-14]")
 * becomes citation parts the panel can link to the transcript.
 */
export function splitCitations(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const pattern = /\[((?:msg-\d+)(?:\s*,\s*msg-\d+)*)\]/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    if (start > last) parts.push({ kind: 'text', text: text.slice(last, start) });
    for (const id of match[1]!.split(',')) parts.push({ kind: 'citation', messageId: id.trim() });
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  return parts;
}

/** One-click questions; each is also a request the demo Head understands. */
export const HEAD_QUICK_PROMPTS = ['Summarise so far', 'Who disagrees?', "What's unresolved?"];
