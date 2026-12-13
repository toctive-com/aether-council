import type { CouncilAgent, CouncilIndex, SessionMode, SubAgent } from '@aether/shared';
import type { AwarenessLine, FindingRecord, PriorClaim, StepRef } from '../engine/types.js';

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
    '3. Cite a sub-agent only when its reported finding supports the claim.',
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
    ...findings.map(
      (f) =>
        `- "${f.subAgentId}" (${index.subAgent(f.subAgentId)?.name ?? f.subAgentId}, ${f.severity}): ${f.findingSummary}`,
    ),
  ].join('\n');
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
  ) {
    const labels = sub.scopeTags.map((t) => index.scopeItem(t)?.label ?? t).join(', ');
    return {
      system: [
        `You are ${sub.name}, a specialist sub-agent who reports privately to ${agent.name} (${agent.roleTitle}).`,
        `Your task: ${sub.task}`,
        `Stay strictly within: ${labels}.`,
        'You see only the user’s prompt. You never address the user or other council members.',
        'Reply with JSON only, matching the provided schema.',
      ].join('\n'),
      user: [
        sessionHeader(mode, prompt),
        '',
        'Return one compact finding (one or two sentences, specific to the prompt) and its severity:',
        'info = worth knowing; notable = should be addressed; critical = blocks the proposal as it stands.',
      ].join('\n'),
    };
  },

  position(
    index: CouncilIndex,
    agent: CouncilAgent,
    mode: Exclude<SessionMode, 'goal'>,
    prompt: string,
    findings: readonly FindingRecord[],
    repairFeedback?: string,
  ) {
    return {
      system: agentSystemPrompt(index, agent),
      user: withRepair(
        [
          sessionHeader(mode, prompt),
          '',
          findingsBlock(index, findings),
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
    findings: readonly FindingRecord[],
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
          findingsBlock(index, findings),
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
    findings: readonly FindingRecord[],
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
          findingsBlock(index, findings),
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
    findings: readonly FindingRecord[],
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
          findingsBlock(index, findings),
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
    findings: readonly FindingRecord[],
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
          findingsBlock(index, findings),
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
    findings: readonly FindingRecord[],
    repairFeedback?: string,
  ) {
    return {
      system: agentSystemPrompt(index, agent),
      user: withRepair(
        [
          sessionHeader('goal', prompt),
          '',
          findingsBlock(index, findings),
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
