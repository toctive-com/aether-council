import type { ConfigIssue } from '../schema/council.js';

/**
 * Reference resolution for the assistant. People (and LLMs) name things the way they read
 * them in the UI: "Economics", "the latency lane". Every edit therefore accepts an id *or* a
 * case-insensitive display name, and turns misses into messages that list valid choices.
 */

export type Resolution<T> = { ok: true; value: T } | { ok: false; message: string };

/** How to read an id and a display name off a candidate, and what to call it in messages. */
export interface ReferenceKeys<T> {
  id: (item: T) => string;
  name: (item: T) => string;
  /** Singular noun used in messages: "member", "sub-agent", "lane". */
  noun: string;
  /** Optional qualifier appended to messages, e.g. `in Economics`. */
  where?: string;
  /** How a candidate is described in "did you mean" lists. Defaults to `Name (id)`. */
  describe?: (item: T) => string;
}

/** Longest candidate list quoted in an error message; the rest is summarised as "and N more". */
const MAX_LISTED = 12;

/** Case-, whitespace- and punctuation-spacing-insensitive form used for name matching. */
export function normalizeName(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** "A, B and 3 more", bounded so a 64-member council doesn't flood the message. */
export function listForHumans(items: readonly string[], max = MAX_LISTED): string {
  if (items.length === 0) return 'none';
  if (items.length <= max) return items.join(', ');
  return `${items.slice(0, max).join(', ')} and ${items.length - max} more`;
}

/**
 * Finds the one candidate an id-or-name reference points to. Exact id wins, then a
 * case-insensitive id, then a case-insensitive name. Ambiguous names are an error (the
 * caller should use the id), never a guess.
 */
export function resolveReference<T>(
  items: readonly T[],
  ref: string,
  keys: ReferenceKeys<T>,
): Resolution<T> {
  const describe = keys.describe ?? ((item: T) => `${keys.name(item)} (${keys.id(item)})`);
  const where = keys.where ? ` ${keys.where}` : '';
  const wanted = normalizeName(ref);

  const exact = items.find((item) => keys.id(item) === ref.trim());
  if (exact !== undefined) return { ok: true, value: exact };

  const byId = items.find((item) => keys.id(item).toLowerCase() === wanted);
  if (byId !== undefined) return { ok: true, value: byId };

  const byName = items.filter((item) => normalizeName(keys.name(item)) === wanted);
  const [only] = byName;
  if (byName.length === 1 && only !== undefined) return { ok: true, value: only };
  if (byName.length > 1) {
    return {
      ok: false,
      message: `"${ref}" matches several ${keys.noun}s${where}: ${listForHumans(byName.map(describe))}. Use the id instead.`,
    };
  }
  if (items.length === 0) {
    return { ok: false, message: `There is no ${keys.noun}${where} to match "${ref}".` };
  }
  return {
    ok: false,
    message: `No ${keys.noun}${where} matches "${ref}". Valid ${keys.noun}s: ${listForHumans(items.map(describe))}.`,
  };
}

/** Builds a {@link ConfigIssue}; paths are dotted like the ones `parseCouncilConfig` reports. */
export function issueAt(path: readonly (string | number)[], message: string): ConfigIssue {
  return { path: path.map(String).join('.'), message };
}
