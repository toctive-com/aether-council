import type { SessionMode, SessionPhase } from '@aether/shared';

/** User-facing names, shared by the header, composer and pages. */
export const MODE_LABEL: Record<SessionMode, string> = {
  problem: 'Problem Analysis',
  debate: 'Open Debate',
  goal: 'Goal & Execution Plan',
};

export const MODE_HINT: Record<SessionMode, string> = {
  problem: 'Each member analyses the problem strictly from its own lane.',
  debate: 'Members take positions, then cross-examine where their lanes intersect.',
  goal: 'Each member plans only the steps it owns; the council stitches one execution plan.',
};

export const PHASE_LABEL: Record<SessionPhase, string> = {
  dispatch: 'Dispatching',
  subagents: 'Sub-agents working',
  round: 'Council round',
  cross_exam: 'Cross-examination',
  linking: 'Linking the plan',
  synthesis: 'Synthesis',
  awaiting_user: 'Awaiting you',
  spotlight: 'Spotlight discussion',
};
