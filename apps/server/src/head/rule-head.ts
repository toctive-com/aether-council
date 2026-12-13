import type { AgentId, HeadAction } from '@aether/shared';
import { headSummary, readMessages, resolveMember } from './digest.js';
import type {
  HeadBrain,
  HeadReplyDraft,
  HeadToolResult,
  HeadTools,
  HeadTurnInput,
} from './types.js';

/**
 * The Head of Council in demo mode: a deterministic interpreter for a fixed set of
 * commands. It uses the same tools as the live Head, so everything it does on the floor is
 * real; it just cannot understand free text.
 */

/** The commands the demo Head understands, as shown to the user. X is a member, P a question. */
export const HEAD_DEMO_COMMANDS: readonly {
  readonly what: string;
  readonly examples: readonly string[];
}[] = [
  { what: 'Summarise the session', examples: ['summarise so far', 'where are we?'] },
  { what: 'Points of contention', examples: ['who disagrees?', "what's unresolved?"] },
  { what: "A member's messages", examples: ['what did X say?'] },
  { what: 'Ask members', examples: ['ask X about P', 'ask everyone about P'] },
  { what: 'Run the floor', examples: ['1-on-1 with X', 'end the 1-on-1', 'invite X', 'dismiss X'] },
  { what: 'Pacing', examples: ['pause', 'resume'] },
];

const HELP = [
  'In demo mode I understand these requests (X is a member, P a question):',
  ...HEAD_DEMO_COMMANDS.map((c) => `- ${c.what}: ${c.examples.map((e) => `“${e}”`).join(' · ')}`),
].join('\n');

type Rule = {
  readonly pattern: RegExp;
  readonly run: (
    match: RegExpExecArray,
    input: HeadTurnInput,
    tools: HeadTools,
  ) => Promise<HeadReplyDraft>;
};

const answer = (text: string, citations: readonly string[] = []): HeadReplyDraft => ({
  text,
  citations,
  kind: 'answer',
});

const fromTool = (result: HeadToolResult, lead = ''): HeadReplyDraft =>
  result.ok ? answer(`${lead}${result.observation}`, result.citations) : answer(result.observation);

/**
 * Turns the words after "ask X" into what the Head says to members: "about the launch date"
 * → "What is your view on the launch date?", "whether we can ship" → "Do you think we can
 * ship?", "to check the budget" → "Please check the budget.", anything else as a question.
 */
export function phraseQuestion(how: string | undefined, what: string): string {
  const t = what.trim().replace(/[.!?]+$/, '');
  switch (how) {
    case 'about':
      return `What is your view on ${t}?`;
    case 'whether':
    case 'if':
      return `Do you think ${t}?`;
    case 'to':
      return `Please ${t}.`;
    default:
      return `${t.charAt(0).toUpperCase()}${t.slice(1)}?`;
  }
}

function member(input: HeadTurnInput, ref: string): AgentId | null {
  return resolveMember(input.index, ref);
}

const unknownMember = (input: HeadTurnInput, ref: string): HeadReplyDraft =>
  answer(
    `There is no member called “${ref}” on this council. The members are ${input.index.council.agents
      .map((a) => a.name)
      .join(', ')}.`,
  );

function floor(action: HeadAction, needsMember: boolean): Rule['run'] {
  return async (match, input, tools) => {
    let agentId: AgentId | null = null;
    if (needsMember) {
      const ref = match.groups?.['who'] ?? '';
      agentId = member(input, ref);
      if (agentId === null) return unknownMember(input, ref);
    }
    return fromTool(await tools.act(action, agentId));
  };
}

const RULES: readonly Rule[] = [
  {
    pattern: /^(help|what can you do|commands)\b/i,
    run: () => Promise.resolve(answer(HELP)),
  },
  {
    pattern: /^what (did|does|has) (?<who>.+?) (say|said|think|propose|recommend)\b/i,
    run: (m, input) => {
      const ref = m.groups?.['who'] ?? '';
      const agentId = member(input, ref);
      if (agentId === null) return Promise.resolve(unknownMember(input, ref));
      return Promise.resolve(
        fromTool(readMessages(input.index, input.view, input.headName, { agentId })),
      );
    },
  },
  {
    pattern:
      /^ask (everyone|everybody|all|all members|the council|the whole council)(?: (?<how>about|whether|if|to)|:|,)?\s+(?<what>.+)$/i,
    run: async (m, _input, tools) =>
      fromTool(
        await tools.askMembers('all', phraseQuestion(m.groups?.['how'], m.groups?.['what'] ?? '')),
        'I asked the council. ',
      ),
  },
  {
    pattern: /^ask (?<who>.+?)(?: (?<how>about|whether|if|to)|:|,)\s*(?<what>.+)$/i,
    run: async (m, input, tools) => {
      const ref = m.groups?.['who'] ?? '';
      const agentId = member(input, ref);
      if (agentId === null) return unknownMember(input, ref);
      const name = input.index.agent(agentId)?.name ?? agentId;
      return fromTool(
        await tools.askMembers(
          [agentId],
          phraseQuestion(m.groups?.['how'], m.groups?.['what'] ?? ''),
        ),
        `I asked ${name}. `,
      );
    },
  },
  {
    pattern: /^(end|stop|close|finish) (the )?(1-on-1|one-on-one|1:1|spotlight)\b/i,
    run: floor('end_spotlight', false),
  },
  {
    pattern: /^(start (a )?)?(1-on-1|one-on-one|1:1|spotlight)( with)? (?<who>.+)$/i,
    run: floor('spotlight', true),
  },
  { pattern: /^(invite|let) (?<who>.+?)( speak| in)?$/i, run: floor('invite', true) },
  { pattern: /^dismiss (?<who>.+?)(['’]s hand)?$/i, run: floor('dismiss', true) },
  // Whole requests only: "wait, what did Legal say?" or "continue the summary" are not pacing.
  {
    pattern: /^(pause|hold on)( the session| for now| please)?$/i,
    run: floor('pause', false),
  },
  {
    pattern: /^(resume|unpause|continue|go on)( the session| please)?$/i,
    run: floor('resume', false),
  },
  // Last: these words also appear inside the more specific requests above.
  {
    pattern: /\b(disagree\w*|conflicts?|contention|unresolved|open questions?)\b/i,
    run: (_m, input) => {
      const lines: string[] = [];
      const citations: string[] = [];
      const name = (id: string) => input.index.agent(id)?.name ?? id;
      for (const entry of input.view.transcript) {
        if (entry.kind === 'challenge') {
          lines.push(
            `- ${name(entry.challengerId)} challenged ${name(entry.targetAgentId)} [${entry.targetMessageId}]`,
          );
          citations.push(entry.targetMessageId);
        }
      }
      for (const id of input.index.agentIds) {
        const hand = input.view.agents[id]?.pendingPing;
        if (hand) {
          lines.push(
            `- ${name(id)} has a hand raised: ${hand.reasonInScope} [${hand.triggeringMessageId}]`,
          );
          citations.push(hand.triggeringMessageId);
        }
      }
      return Promise.resolve(
        lines.length === 0
          ? answer(
              'No open disagreements so far: nobody has challenged a position or raised a hand.',
            )
          : answer(['Open points of contention:', ...lines].join('\n'), [...new Set(citations)]),
      );
    },
  },
  {
    pattern: /\b(summar(y|ise|ize)|recap|where are we|so far|catch me up)\b/i,
    run: (_m, input) => {
      const { text, citations } = headSummary(input.index, input.view);
      return Promise.resolve({ text, citations, kind: 'summary' });
    },
  },
];

/** Single spaces, no trailing punctuation or leading "please"; letter case is kept. */
export function normalizeHeadCommand(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(please|can you|could you|would you)\s+/i, '')
    .replace(/[\s.!?]+$/, '');
}

export class RuleHeadBrain implements HeadBrain {
  readonly kind = 'rules' as const;

  async turn(input: HeadTurnInput, tools: HeadTools): Promise<HeadReplyDraft> {
    const command = normalizeHeadCommand(input.question);
    for (const rule of RULES) {
      const match = rule.pattern.exec(command);
      if (match) return rule.run(match, input, tools);
    }
    return answer(`I didn't understand that. ${HELP}`);
  }
}
