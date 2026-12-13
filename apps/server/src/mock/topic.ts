const STOP_WORDS = new Set(
  `a an and are as at be been before being but by can could did do does doing for from had has have
  how i if in into is it its just let me might more most must my need needs no not now of on or our
  ours out over own should so some such than that the their them then there these they this those
  through to too under until up us very was we were what when where which while who whom why will
  with would you your yours after again against all also any because both down during each few
  further here once only other same shall while about above below between within without
  plan planning want wants going get got make making think consider considering ideas idea
  best way ways even though although entirely most many much every ever still really quite
  motion resolved whether`.split(/\s+/),
);

/** Determiners skipped inside a phrase without ending it: "rebuild our checkout" → "rebuild checkout". */
const TRANSPARENT = new Set(['a', 'an', 'the', 'our', 'my', 'your', 'their', 'its']);

export interface PromptFocus {
  /** The leading phrase the council talks about, e.g. "rebuild checkout". */
  readonly primary: string;
  /** Distinct key phrases in order of appearance (primary first). */
  readonly phrases: readonly string[];
}

const MAX_PHRASE_WORDS = 3;
const FALLBACK = 'this proposal';

/**
 * Pulls short key phrases out of a prompt without an NLP dependency: runs of up to three
 * consecutive non-stop-words, in order. Good enough to make mock output read as specific
 * to the user's prompt.
 */
export function extractFocus(prompt: string): PromptFocus {
  // Keep "$29", "€10k" and "C++" intact; split on everything else that is not part of a word.
  // Links are sources, not topics ("https example com" is nobody's focus).
  const tokens = prompt
    .replace(/\bhttps?:\/\/\S+/giu, ' ')
    .split(/[^\p{L}\p{N}+'’$€£%-]+/u)
    .filter((t) => t.length > 0);
  const phrases: string[] = [];
  let run: string[] = [];

  const flush = () => {
    if (run.length > 0) {
      const phrase = run.join(' ');
      if (!phrases.some((p) => p.toLowerCase() === phrase.toLowerCase())) phrases.push(phrase);
    }
    run = [];
  };

  for (const token of tokens) {
    const word = token.replace(/^['’-]+|['’-]+$/g, '');
    const isContent =
      word.length > 0 &&
      !STOP_WORDS.has(word.toLowerCase()) &&
      (word.length > 2 || /\d/.test(word) || /^[A-Z]{2}$/.test(word)); // keep "Q3", "EU", "UX"
    if (!isContent) {
      if (!TRANSPARENT.has(word.toLowerCase())) flush();
      continue;
    }
    run.push(word);
    if (run.length === MAX_PHRASE_WORDS) flush();
  }
  flush();

  // Lower-case a sentence-initial capital ("Launch paid tier") but keep acronyms and
  // multi-word proper nouns ("Black Friday traffic").
  const firstToken = tokens[0] ?? '';
  const isSentenceCase = (p: string) => {
    const [first = '', second = ''] = p.split(' ');
    return /^[A-Z][a-z]/.test(first) && !/^[A-Z]/.test(second) && p.startsWith(firstToken);
  };
  const normalised = phrases.map((p, i) =>
    i === 0 && isSentenceCase(p) ? p[0]!.toLowerCase() + p.slice(1) : p,
  );
  return {
    primary: normalised[0] ?? FALLBACK,
    phrases: normalised.length > 0 ? normalised : [FALLBACK],
  };
}
