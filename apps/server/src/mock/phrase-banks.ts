import type { SessionMode, Severity, SubAgentKind } from '@aether/shared';

/**
 * Sentence templates for the mock engine. Placeholders in braces are filled by `fill()`.
 * Templates are generic on purpose: they are filled from each scope item's label and
 * signals and from the prompt's key phrases, so any council (including user-built ones)
 * produces readable, prompt-specific output without per-tag hand-writing.
 */

/**
 * A concern about one of the prompt's key phrases. Issues never repeat the scope label
 * (the surrounding sentence already names it), and never use signal keywords: many of
 * those are adjectives or verbs ("easy", "hire") that only make sense for matching.
 */
export const ISSUE_TEMPLATES = [
  'unstated assumptions about {phrase}',
  'no clear owner for {phrase}',
  'untested edge cases in {phrase}',
  'no agreed target for {phrase}',
  'an untracked dependency on {phrase}',
  'thin evidence behind {phrase}',
] as const;

export const FINDING_TEMPLATES: Record<SubAgentKind, readonly string[]> = {
  check: [
    '{Label} review of {focus}: {n} gaps found; the largest is {issue}.',
    'Checked {focus} against {label} expectations: {pass} of {total} items pass; {issue} does not.',
    '{Label} check flags {issue} in {focus}.',
  ],
  simulation: [
    'Ran {total} scenarios for {focus}; {pct}% hold up and the rest break on {issue}.',
    'Simulated {focus} under stress: {issue} shows up first, around step {n}.',
    'Projected {focus} {n} quarters ahead: it fails on {issue}.',
  ],
  estimate: [
    'Estimated {label} for {focus} at {lo}–{hi} {unit}, driven mostly by {issue}.',
    '{Label} estimate for {focus}: {lo}–{hi} {unit}; most of the uncertainty comes from {issue}.',
  ],
  draft: [
    'Drafted a {label} outline for {focus} in {n} parts; {issue} still needs a decision.',
    'Prepared {n} {label} options for {focus}; the leading one hinges on {issue}.',
  ],
};

export const ESTIMATE_UNITS = [
  'person-weeks',
  'days',
  'percent overhead',
  'review cycles',
] as const;

/** The label never stands as the sentence subject, so plural labels ("Blockers") stay grammatical. */
export const CLAIM_TEMPLATES: Record<Severity, readonly string[]> = {
  critical: [
    'On {label}, {focus} is not ready: {issue} has to be resolved first.',
    'For {label}, this is a blocker: {issue} is unresolved.',
  ],
  notable: [
    'On {label}, {focus} needs attention: I would address {issue} before committing.',
    'For {label}, {issue} will cost us later if we ignore it now.',
  ],
  info: [
    'On {label}, {focus} looks manageable; the only open point is {issue}.',
    'No blocker on {label} for {focus}, though {issue} is worth tracking.',
  ],
};

/** Prefixes that give each session mode its own voice. */
export const MODE_PREFIX: Record<SessionMode, Record<Severity, readonly string[]>> = {
  problem: { critical: [''], notable: [''], info: [''] },
  debate: {
    critical: ['I argue against this as framed.', 'From my lane, the case against is strong.'],
    notable: ['I support this only with conditions.', 'This is defensible, with one condition.'],
    info: ['I support this.', 'From my lane, the case for is solid.'],
  },
  goal: {
    critical: ['Before we start:', 'First, a gating item:'],
    notable: ['To get there safely:', 'For this goal:'],
    info: ['For this goal:', 'To get there:'],
  },
};

export const SLIP_TEMPLATES = [
  'Also, {foreignLabel} will be a problem for {focus}.',
  'And frankly, {foreignLabel} is underestimated here.',
] as const;

export const CHALLENGE_TEMPLATES = [
  "{targetName}'s point on {watchedLabel} reaches into my lane: for {ownLabel}, it means {consequence}.",
  'I need to push back on the {watchedLabel} point from {targetName}: on {ownLabel}, {consequence}.',
] as const;

export const CONSEQUENCE_TEMPLATES = [
  '{issue} becomes a dependency we have to plan for',
  'we need room for {issue}',
  '{issue} moves up the list',
] as const;

export const DEFENSE_TEMPLATES = [
  '{challengerName} is right that this touches {challengerLabel}, but the {label} position stands: {issue} is the reason.',
  'I take the {challengerLabel} concern from {challengerName}; on {label}, I still hold the position because of {issue}.',
] as const;

export const REPLY_TEMPLATES = [
  'On your question about {label}: {issue} is what I would look at first.',
  'From the {label} side, the short answer is that {issue} decides it.',
] as const;

export const PING_REPLY_TEMPLATES = [
  "Raising this from {ownLabel}: {speakerName}'s point means {consequence}.",
  'Thanks for letting me in. On {ownLabel}, {consequence}.',
] as const;

export const STEP_VERBS: Record<SubAgentKind, readonly string[]> = {
  check: ['Validate', 'Audit', 'Review'],
  simulation: ['Stress-test', 'Model', 'Rehearse'],
  estimate: ['Estimate', 'Budget', 'Size'],
  draft: ['Draft', 'Define', 'Outline'],
};

export const CRITERIA_TEMPLATES = [
  '{Label} review signed off by the {role}',
  'No open critical findings on {label}',
  'A measurable {label} target is agreed and written down',
  'Open questions about {phrase} resolved and recorded',
] as const;

/** Replaces `{key}` and `{Key}` (capitalised) placeholders. Unknown keys are left visible. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{([A-Za-z]+)\}/g, (match, key: string) => {
    const lower = key[0]!.toLowerCase() + key.slice(1);
    const value = values[lower];
    if (value === undefined) return match;
    const text = String(value);
    return key[0] === key[0]!.toUpperCase() ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  });
}
