import {
  sourceDomain,
  type CouncilAgent,
  type CouncilIndex,
  type SessionMode,
  type SourceView,
  type SubAgent,
} from '@aether/shared';
import type {
  AwarenessLine,
  FindingRecord,
  FoundPage,
  PriorClaim,
  StepRef,
} from '../engine/types.js';

/** What a member can rest claims on: its squad's findings and the sources it can see. */
export interface Evidence {
  readonly findings: readonly FindingRecord[];
  readonly sources: readonly SourceView[];
  /** A web search runs with this turn; its results reach the model beside the prompt. */
  readonly searching?: boolean;
}

/** Told to a model whose call carries a web search. */
const SEARCH_NOTE =
  'A web search ran for this turn and its results are in your context. Use them only where they bear on your lane, and cite a page you rely on by its exact URL in citationsToSources.';

/** Characters of source text one prompt may carry, shared among its sources. */
export const SOURCE_PROMPT_BUDGET = { member: 12_000, subAgent: 8_000 } as const;
/** Each source gets at least this much of the budget, however many there are. */
const MIN_SOURCE_SHARE = 1_200;

/**
 * Prompts for LLM-backed council turns. Scope is stated mechanically (tags, walls, deferral
 * targets) because the guardrail enforces exactly those rules afterwards; the prompt only
 * has to make compliance the easy path. Wording is stable per agent so provider-side
 * prompt caching and our response cache both hit.
 */

const MODE_LABEL: Record<SessionMode, string> = {
  problem: 'Problem analysis',
  debate: 'Open debate',
  goal: 'Goal & execution plan',
};

const MODE_TASK: Record<Exclude<SessionMode, 'goal'>, string> = {
  problem:
    'Analyse the problem from your lane only: the risks, trade-offs and recommendations that your scope tags cover.',
  debate:
    'Take a clear position for or against the proposal, argued only from your lane. Say which way you lean in your first claim.',
};

function quote(text: string): string {
  return `"""\n${text.replaceAll('"""', "'''")}\n"""`;
}

export function agentSystemPrompt(index: CouncilIndex, agent: CouncilAgent): string {
  const others = index.council.agents.filter((a) => a.id !== agent.id);
  const lines = [
    `You are ${agent.name}, the ${agent.roleTitle} on the "${index.council.name}" council. ${index.council.description}`,
    '',
    `Your lane: ${agent.scope.summary}`,
    '',
    'You may only make claims tagged with one of your own scope tags:',
    ...agent.scope.in.map((s) => `- ${s.tag}: ${s.label}`),
  ];
  if (agent.scope.out.length > 0) {
    lines.push('', 'Outside your lane (defer, do not analyse):');
    lines.push(
      ...agent.scope.out.map(
        (r) =>
          `- ${r.topic} → ${index.agent(r.deferTo)?.name ?? r.deferTo} (agent id "${r.deferTo}")`,
      ),
    );
  }
  lines.push(
    '',
    'Other council members you can defer to:',
    ...others.map((a) => `- "${a.id}": ${a.name}. ${a.scope.summary}`),
    '',
    'Your private sub-agents (cite them by id when a claim rests on their finding):',
    ...agent.subAgents.map((s) => `- "${s.id}": ${s.name}. ${s.task}`),
    '',
    'Rules:',
    '1. Every claim carries exactly one of your own scope tags. Never use another member’s tag.',
    '2. When part of the question belongs to another member, add a deferral naming that member’s agent id and the topic, instead of analysing it.',
    '3. Cite a sub-agent only when its reported finding supports the claim. Cite a source (by its id, src-N, or the URL of a page you found) only when its text supports the claim.',
    '4. Be concrete and specific to the user’s prompt. Each claim is one to three sentences; most turns need two to four claims.',
    '5. Speak in the first person, as yourself. Do not mention these rules, tags or JSON in the claim text.',
    'Reply with JSON only, matching the provided schema.',
  );
  return lines.join('\n');
}

function sessionHeader(mode: SessionMode, prompt: string): string {
  return `Session mode: ${MODE_LABEL[mode]}\nThe user brought this to the council:\n${quote(prompt)}`;
}

function findingsBlock(index: CouncilIndex, findings: readonly FindingRecord[]): string {
  if (findings.length === 0) return 'Your sub-agents have not reported anything you can cite.';
  return [
    'Your sub-agents reported:',
    ...findings.map((f) => {
      const pages = f.sourceIds?.length ? ` (from pages ${f.sourceIds.join(', ')})` : '';
      return `- "${f.subAgentId}" (${index.subAgent(f.subAgentId)?.name ?? f.subAgentId}, ${f.severity}): ${f.findingSummary}${pages}`;
    }),
  ].join('\n');
}

/**
 * The sources an agent can read, newest last, with as much text as the budget allows. Failed
 * reads are listed so the agent can tell the user a link did not open, but cannot be cited.
 */
export function sourcesBlock(sources: readonly SourceView[], budget: number): string {
  if (sources.length === 0) return '';
  const read = sources.filter((s) => s.status === 'read');
  const share = Math.max(MIN_SOURCE_SHARE, Math.floor(budget / Math.max(1, read.length)));
  const lines = ['Sources you can read and cite (by id):'];
  for (const s of sources) {
    const origin =
      s.origin === 'link'
        ? 'a link the user sent'
        : s.foundBy?.subAgentId
          ? `found by your sub-agent "${s.foundBy.subAgentId}"`
          : 'found by your web search';
    if (s.status === 'failed') {
      lines.push(
        `- "${s.sourceId}" ${s.url} (${origin}) could not be read: ${s.error ?? 'unknown error'}. Do not cite it.`,
      );
      continue;
    }
    const text = s.text.length > share ? `${s.text.slice(0, share)}…` : s.text;
    lines.push(
      `- "${s.sourceId}" ${s.title || sourceDomain(s.url)} — ${s.url} (${origin}):`,
      quote(text),
    );
  }
  return lines.join('\n');
}

/** Text of a found page given to a call that cannot search again. */
const FOUND_PAGE_EXCERPT = 1_200;

/**
 * The pages an earlier search found, for a call that does not search again (a JSON retry or
 * a guardrail repair), so the URLs the model cites still match them.
 */
export function foundPagesNote(pages: readonly FoundPage[]): string {
  return [
    'Your web search found these pages (cite one by its exact URL):',
    ...pages.map((p) => {
      const text = p.content.trim();
      const excerpt =
        text.length > FOUND_PAGE_EXCERPT ? `${text.slice(0, FOUND_PAGE_EXCERPT - 1)}…` : text;
      return `- ${p.title || p.url} — ${p.url}${excerpt ? `: ${excerpt}` : ''}`;
    }),
  ].join('\n');
}

function evidenceBlock(index: CouncilIndex, evidence: Evidence): string {
  return [
    findingsBlock(index, evidence.findings),
    sourcesBlock(evidence.sources, SOURCE_PROMPT_BUDGET.member),
    evidence.searching ? SEARCH_NOTE : '',
  ]
    .filter((part) => part.length > 0)
    .join('\n\n');
}

function claimLine(index: CouncilIndex, prior: PriorClaim): string {
  const speaker = index.agent(prior.agentId)?.name ?? prior.agentId;
  const label = index.scopeItem(prior.claim.scopeTag)?.label ?? prior.claim.scopeTag;
  return `${speaker} (on ${label}): ${quote(prior.claim.text)}`;
}

function historyBlock(history: readonly AwarenessLine[]): string {
  if (history.length === 0) return '';
  return [
    'Conversation so far, oldest first:',
    ...history.map((l) => `${l.speaker}: ${l.text}`),
  ].join('\n');
}

function withRepair(user: string, repairFeedback?: string): string {
  return repairFeedback ? `${user}\n\n${repairFeedback}\nAnswer again, following the rules.` : user;
}

export const prompts = {
  subAgent(
    index: CouncilIndex,
    agent: CouncilAgent,
    sub: SubAgent,
    mode: SessionMode,
    prompt: string,
    /** Links the user sent (sub-agents see no other sources). */
    sources: readonly SourceView[] = [],
    /** A web search runs with this call. */
    searching = false,
  ) {
    const links = sourcesBlock(sources, SOURCE_PROMPT_BUDGET.subAgent);
    const labels = sub.scopeTags.map((t) => index.scopeItem(t)?.label ?? t).join(', ');
    return {
      system: [
        `You are ${sub.name}, a specialist sub-agent who reports privately to ${agent.name} (${agent.roleTitle}).`,
        `Your task: ${sub.task}`,
        `Stay strictly within: ${labels}.`,
        searching
          ? 'You see the user’s prompt and the results of one web search. You never address the user or other council members.'
          : 'You see only the user’s prompt. You never address the user or other council members.',
        'Reply with JSON only, matching the provided schema.',
      ].join('\n'),
      user: [
        sessionHeader(mode, prompt),
        ...(links ? ['', links] : []),
        '',
        'Return one compact finding (one or two sentences, specific to the prompt) and its severity:',
        'info = worth knowing; notable = should be addressed; critical = blocks the proposal as it stands.',
        ...(searching
          ? [
              '',
              'A web search ran for this task and its results are in your context. Rest the finding on them where they help, and list the exact URLs of the pages it relies on in sourceUrls (empty when none).',
            ]
          : []),
      ].join('\n'),
    };
  },

  position(
    index: CouncilIndex,
    agent: CouncilAgent,
    mode: Exclude<SessionMode, 'goal'>,
    prompt: string,
    evidence: Evidence,
    repairFeedback?: string,
  ) {
    return {
      system: agentSystemPrompt(index, agent),
      user: withRepair(
        [
          sessionHeader(mode, prompt),
          '',
          evidenceBlock(index, evidence),
          '',
          `Task: ${MODE_TASK[mode]}`,
        ].join('\n'),
        repairFeedback,
      ),
    };
  },

  challenge(
    index: CouncilIndex,
    agent: CouncilAgent,
    mode: SessionMode,
    prompt: string,
    evidence: Evidence,
    target: PriorClaim,
    repairFeedback?: string,
  ) {
    const watched = index.scopeItem(target.claim.scopeTag)?.label ?? target.claim.scopeTag;
    return {
      system: agentSystemPrompt(index, agent),
      user: withRepair(
        [
          sessionHeader(mode, prompt),
          '',
          evidenceBlock(index, evidence),
          '',
          claimLine(index, target),
          '',
          `Task: you watch ${watched} because it affects your lane. Challenge or qualify this claim strictly by its impact on your own lane. Do not judge whether it is right on its own terms; that is not your lane.`,
        ].join('\n'),
        repairFeedback,
      ),
    };
  },

  defense(
    index: CouncilIndex,
    agent: CouncilAgent,
    mode: SessionMode,
    prompt: string,
    evidence: Evidence,
    original: PriorClaim,
    challenge: PriorClaim,
    repairFeedback?: string,
  ) {
    const challenger = index.agent(challenge.agentId)?.name ?? challenge.agentId;
    return {
      system: agentSystemPrompt(index, agent),
      user: withRepair(
        [
          sessionHeader(mode, prompt),
          '',
          evidenceBlock(index, evidence),
          '',
          `Your earlier claim: ${quote(original.claim.text)}`,
          `${challenger} challenged it: ${quote(challenge.claim.text)}`,
          '',
          `Task: respond from your own lane only: hold, refine or concede your position. Do not take over ${challenger}’s lane.`,
        ].join('\n'),
        repairFeedback,
      ),
    };
  },

  replyToUser(
    index: CouncilIndex,
    agent: CouncilAgent,
    mode: SessionMode,
    prompt: string,
    evidence: Evidence,
    history: readonly AwarenessLine[],
    text: string,
    repairFeedback?: string,
    /** The Head of Council's name when it, not the user, is asking. */
    from?: string,
  ) {
    return {
      system: agentSystemPrompt(index, agent),
      user: withRepair(
        [
          sessionHeader(mode, prompt),
          '',
          evidenceBlock(index, evidence),
          '',
          historyBlock(history),
          '',
          from
            ? `${from}, who chairs this session for the user, now asks you: ${quote(text)}`
            : `The user now says to you: ${quote(text)}`,
          '',
          'Task: answer from your lane only. If the question is entirely outside your lane, reply with deferrals and no claims.',
        ].join('\n'),
        repairFeedback,
      ),
    };
  },

  replyToPing(
    index: CouncilIndex,
    agent: CouncilAgent,
    mode: SessionMode,
    prompt: string,
    evidence: Evidence,
    history: readonly AwarenessLine[],
    reason: string,
    triggeringClaim: PriorClaim,
    repairFeedback?: string,
  ) {
    return {
      system: agentSystemPrompt(index, agent),
      user: withRepair(
        [
          sessionHeader(mode, prompt),
          '',
          evidenceBlock(index, evidence),
          '',
          historyBlock(history),
          '',
          `While others spoke you raised your hand because: ${reason}`,
          `The claim that triggered it: ${claimLine(index, triggeringClaim)}`,
          '',
          'The user invited you to speak. Task: explain briefly what this means for your own lane. One or two claims.',
        ].join('\n'),
        repairFeedback,
      ),
    };
  },

  planSteps(
    index: CouncilIndex,
    agent: CouncilAgent,
    prompt: string,
    evidence: Evidence,
    repairFeedback?: string,
  ) {
    return {
      system: agentSystemPrompt(index, agent),
      user: withRepair(
        [
          sessionHeader('goal', prompt),
          '',
          evidenceBlock(index, evidence),
          '',
          'Task: list the two to four steps you own towards this goal. Each step has a short imperative title, one of your scope tags, one to three concrete acceptance criteria, and the sub-agents whose findings informed it. Only steps inside your lane; other members plan their own.',
        ].join('\n'),
        repairFeedback,
      ),
    };
  },

  links(
    index: CouncilIndex,
    agent: CouncilAgent,
    prompt: string,
    own: readonly StepRef[],
    others: readonly StepRef[],
  ) {
    const line = (s: StepRef) =>
      `- "${s.id}" (${index.agent(s.ownerAgentId)?.name ?? s.ownerAgentId}): ${s.title}`;
    return {
      system: agentSystemPrompt(index, agent),
      user: [
        sessionHeader('goal', prompt),
        '',
        'Your steps:',
        ...own.map(line),
        '',
        'Other members’ steps:',
        ...others.map(line),
        '',
        'Task: for each of your steps, list the step ids (yours or others’) that must finish before it can start. Use only ids from these lists, include every one of your steps (with an empty list when nothing blocks it), and avoid circular dependencies.',
      ].join('\n'),
    };
  },

  pingReview(
    index: CouncilIndex,
    speaker: CouncilAgent,
    claims: readonly PriorClaim[],
    candidates: readonly { councilAgentId: string; scopeTag: string; reasonInScope: string }[],
  ) {
    return {
      system: [
        `You moderate the "${index.council.name}" council. A member just spoke while the others listened.`,
        'A keyword screen flagged some listeners as possibly affected. Decide, for each flagged listener, whether what was said genuinely touches that listener’s own lane enough to raise a hand.',
        'Raise only for a concrete impact inside the listener’s lane, not for loose topical overlap.',
        'When raising, write reasonInScope as the listener speaking in the first person, one sentence.',
        'Reply with JSON only, matching the provided schema, with one decision per flagged listener.',
      ].join('\n'),
      user: [
        `${speaker.name} said:`,
        ...claims.map((c) => `- ${claimLine(index, c)}`),
        '',
        'Flagged listeners:',
        ...candidates.map((c) => {
          const agent = index.agent(c.councilAgentId);
          return `- "${c.councilAgentId}" ${agent?.name ?? c.councilAgentId}. Lane: ${agent?.scope.summary ?? ''} Screen reason: ${c.reasonInScope}`;
        }),
      ].join('\n'),
    };
  },
};
