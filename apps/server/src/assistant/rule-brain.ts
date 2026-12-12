import {
  MIN_AGENTS,
  MIN_SUB_AGENTS,
  listForHumans,
  normalizeName,
  type AssistantTool,
  type AssistantToolTrace,
  type NewMemberInput,
  type NewSubAgentInput,
  type SessionMode,
} from '@aether/shared';
import {
  REVIEW_HINT,
  type AssistantBrain,
  type AssistantBrainInput,
  type AssistantTurn,
  type CouncilBrief,
} from './brain.js';
import { toTrace, type ToolOutcome } from './tools.js';

/**
 * The assistant in demo mode: a deterministic interpreter for a documented set of plain
 * commands. Matching is case-insensitive and tolerates quotes around names and trailing
 * punctuation. Anything it does not understand gets an honest reply listing what it can do.
 *
 * Wherever a council is named, its id or name works ("Strategy Council", "strategy-council",
 * or just "strategy"). On a council page, "this council", "this" and "it" mean that council,
 * and member commands without a council ("add member Legal") use it too.
 */

/* ------------------------------------------------------------- phrase set */

export type RuleIntent =
  | 'help'
  | 'list_councils'
  | 'list_sessions'
  | 'show_council'
  | 'create_council'
  | 'add_sub_agent'
  | 'add_member'
  | 'remove_sub_agent'
  | 'remove_member'
  | 'rename_council'
  | 'delete_council'
  | 'start_session'
  | 'explain';

export interface RulePhrase {
  readonly intent: RuleIntent;
  /** Tried in order against the normalised message; the first match wins. */
  readonly patterns: readonly RegExp[];
  /** Canonical forms, for help replies and docs. `X` = council, `Y` = member, `S` = sub-agent. */
  readonly examples: readonly string[];
}

const SUB = 'sub-?agents?';

/**
 * Every command the rule brain understands, in matching order. Exported so docs and the
 * web UI can list them; tests cover every example.
 */
export const RULE_PHRASES: readonly RulePhrase[] = [
  {
    intent: 'help',
    patterns: [/^(?:help|commands|\?|what can you do|what can i (?:say|ask|do))$/i],
    examples: ['help'],
  },
  {
    intent: 'list_councils',
    patterns: [
      /^(?:please )?(?:list|show)(?: me)?(?: all| my| the)? councils$/i,
      /^(?:what|which) councils (?:are there|do i have|exist)$/i,
    ],
    examples: ['list councils', 'show councils'],
  },
  {
    intent: 'list_sessions',
    patterns: [
      /^(?:please )?(?:list|show)(?: me)?(?: all| my| the)?(?: recent)? sessions$/i,
      /^recent sessions$/i,
    ],
    examples: ['list sessions', 'recent sessions'],
  },
  {
    intent: 'show_council',
    patterns: [
      /^what(?:'s| is) in (.+)$/i,
      /^who(?:'s| is) (?:in|on) (.+)$/i,
      /^(?:show|describe|open|get)(?: me)?(?: the)?(?: council)? (.+)$/i,
    ],
    examples: ['show council X', "what's in X"],
  },
  {
    intent: 'create_council',
    patterns: [
      /^(?:please )?(?:create|make|build|set up)(?: me)?(?: a| an)?(?: new)? council(?: called| named)? (.+?)(?: with(?: the)?(?: members?)? (.+))?$/i,
      /^new council(?: called| named)? (.+?)(?: with(?: the)?(?: members?)? (.+))?$/i,
    ],
    examples: ['create a council called X with members A, B and C'],
  },
  {
    intent: 'add_sub_agent',
    patterns: [
      new RegExp(
        `^add (?:a |an |another |the )?(?:new )?${SUB} (?:called |named )?(.+?) to (.+?)(?: in (.+?))?$`,
        'i',
      ),
    ],
    examples: ['add sub-agent S to Y in X'],
  },
  {
    intent: 'add_member',
    patterns: [
      new RegExp(
        `^add (?:a |an |another |the )?(?:new )?member (?:called |named )?(.+?)(?: to (.+?))?(?: with(?: the)? ${SUB} (.+))?$`,
        'i',
      ),
    ],
    examples: ['add a member Y to X with sub-agents A and B', 'add member Y to X'],
  },
  {
    intent: 'remove_sub_agent',
    patterns: [
      new RegExp(`^(?:remove|delete) (?:the )?${SUB} (.+?) from (.+?)(?: in (.+?))?$`, 'i'),
    ],
    examples: ['remove sub-agent S from Y in X'],
  },
  {
    intent: 'remove_member',
    patterns: [/^remove (?:the )?(?:member )?(.+?) from (.+)$/i, /^remove (?:the )?member (.+)$/i],
    examples: ['remove Y from X'],
  },
  {
    intent: 'rename_council',
    patterns: [/^rename (?:the )?(?:council )?(.+?) to (.+)$/i],
    examples: ['rename X to Z'],
  },
  {
    intent: 'delete_council',
    patterns: [/^delete (?:the )?(?:council )?(.+)$/i],
    examples: ['delete council X'],
  },
  {
    intent: 'start_session',
    patterns: [
      /^(?:please )?(?:start|run|convene|begin|hold)(?: a| an)? (problem|debate|goal)(?: analysis| plan)?(?: session)? (?:with|using|on) (.+?) (?:about|on|for) (.+)$/i,
      /^(debate|analy[sz]e|plan) (.+) with (.+?)$/i,
    ],
    examples: [
      'start a debate with X about P',
      'start a problem session with X about P',
      'debate P with X',
    ],
  },
  {
    intent: 'explain',
    patterns: [
      /^(?:what(?:'s| is| are| does)|how (?:do|does|can|should|is)|why (?:do|does|did|is|are|can't|cant)|explain|tell me about) .+$/i,
    ],
    examples: ['what is spotlight?', 'how do exports work?', 'explain deferrals'],
  },
];

/** "a debate", "analyse" → session mode. */
const MODE_WORDS: Record<string, SessionMode> = {
  problem: 'problem',
  debate: 'debate',
  goal: 'goal',
  analyse: 'problem',
  analyze: 'problem',
  plan: 'goal',
};

/** References to the council of the page the user is on. */
const PRONOUNS: ReadonlySet<string> = new Set([
  'it',
  'this',
  'this one',
  'here',
  'this council',
  'the council',
  'current council',
  'the current council',
]);

/* ------------------------------------------------------------- utilities */

/** Collapses whitespace, unifies curly quotes and drops trailing punctuation. */
export function normalizeCommand(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?;:,]+$/, '')
    .trim();
}

/** Strips surrounding quotes from a captured name. */
export function unquote(text: string): string {
  return text
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
}

/** "A, B and C" / "A and B" → ["A", "B", "C"]. Names cannot contain commas or " and ". */
export function splitList(text: string): string[] {
  return text
    .split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/i)
    .map(unquote)
    .filter((part) => part.length > 0);
}

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max).trim() : text);

const NAME_MAX = 60;
const SUFFIX_ROOM = NAME_MAX - ' Researcher'.length;

/** The two sub-agents a member gets when none are named. */
export function defaultSubAgents(memberName: string): NewSubAgentInput[] {
  const short = clip(memberName, SUFFIX_ROOM);
  return [
    {
      name: `${short} Researcher`,
      task: clip(
        `Research the ${memberName} side of the question and report the key finding.`,
        240,
      ),
      kind: 'check',
    },
    {
      name: `${short} Reviewer`,
      task: clip(`Review the ${memberName} position for gaps, risks and weak evidence.`, 240),
      kind: 'check',
    },
  ];
}

/** A named sub-agent with a generic task; its kind is inferred from the name. */
export function namedSubAgent(memberName: string, name: string): NewSubAgentInput {
  return { name: clip(name, NAME_MAX), task: clip(`Support ${memberName} on ${name}.`, 240) };
}

/**
 * A complete member from just a name: one lane named after it and, unless sub-agents are
 * named, a Researcher and a Reviewer. Fewer than two named sub-agents are topped up.
 */
export function defaultMemberInput(
  name: string,
  subAgentNames: readonly string[] = [],
): NewMemberInput {
  const memberName = clip(name.trim(), NAME_MAX);
  const named = subAgentNames.map((sub) => namedSubAgent(memberName, sub));
  const taken = new Set(named.map((s) => normalizeName(s.name)));
  const padding = defaultSubAgents(memberName).filter((s) => !taken.has(normalizeName(s.name)));
  const subAgents =
    named.length >= MIN_SUB_AGENTS ? named : [...named, ...padding].slice(0, MIN_SUB_AGENTS);
  return {
    name: memberName,
    roleTitle: clip(`${memberName} Lead`, 80),
    scopeSummary: clip(
      `Owns the ${memberName} perspective on every question and defers everything else.`,
      280,
    ),
    lanes: [{ label: clip(memberName, 80) }],
    subAgents,
  };
}

type CouncilLookup = { ok: true; council: CouncilBrief } | { ok: false; reply: string };

const withoutCouncilWord = (text: string) =>
  normalizeName(text)
    .replace(/^the /, '')
    .replace(/ council$/, '');

/**
 * Finds the council a phrase names: by id, by name, or by name without "council"
 * ("strategy" → "Strategy Council"). Pronouns use the page's council.
 */
export function findCouncil(ref: string | undefined, input: AssistantBrainInput): CouncilLookup {
  const { councils, context } = input;
  const wanted = ref === undefined ? undefined : unquote(ref);
  if (wanted === undefined || PRONOUNS.has(normalizeName(wanted))) {
    const current = councils.find((c) => c.id === context.councilId);
    if (current) return { ok: true, council: current };
    return {
      ok: false,
      reply:
        'Which council do you mean? Name it (for example “Strategy Council”), or open its page and say “this council”.',
    };
  }
  const key = normalizeName(wanted);
  const match =
    councils.find((c) => c.id === wanted) ??
    councils.find((c) => c.id.toLowerCase() === key) ??
    councils.find((c) => normalizeName(c.name) === key) ??
    councils.find((c) => withoutCouncilWord(c.name) === withoutCouncilWord(wanted));
  if (match) return { ok: true, council: match };
  return {
    ok: false,
    reply: `I couldn't find a council called “${wanted}”. Your councils: ${listForHumans(councils.map((c) => c.name))}.`,
  };
}

/* ---------------------------------------------------------------- replies */

const examplesList = () =>
  RULE_PHRASES.flatMap((phrase) => phrase.examples)
    .map((example) => `• ${example}`)
    .join('\n');

export const HELP_TEXT = `I'm running in demo mode, so I understand plain commands like these (X is a council, Y a member, S a sub-agent, P a prompt):\n${examplesList()}\nWherever a council is named, “this council” works on its page. Every change is a proposal you confirm first.`;

const notUnderstood = (text: string) =>
  `Sorry, I didn't understand “${clip(text, 120)}”. In demo mode I only understand a fixed set of commands:\n${examplesList()}`;

/** A proposal's reply, or why it could not be made (issue messages without paths). */
function proposalReply(outcome: ToolOutcome): string {
  if (!outcome.ok) {
    const details = outcome.issues
      .map((issue) => issue.message)
      .filter((message) => !outcome.message.includes(message));
    return [`I couldn't prepare that. ${outcome.message}`, ...details.map((d) => `• ${d}`)].join(
      '\n',
    );
  }
  const proposal = outcome.proposal;
  if (!proposal) return outcome.observation;
  const notes =
    proposal.notes.length > 0 ? `\n${proposal.notes.map((n) => `• ${n}`).join('\n')}` : '';
  return `Here's the proposal: ${proposal.summary}.${notes}\n${REVIEW_HINT}`;
}

/* --------------------------------------------------------------- handlers */

interface Turn {
  readonly input: AssistantBrainInput;
  readonly trace: AssistantToolTrace[];
  call(tool: AssistantTool, args: unknown): Promise<ToolOutcome>;
  reply(text: string): AssistantTurn;
}

type IntentHandler = (match: RegExpExecArray, turn: Turn) => Promise<AssistantTurn>;

/** Runs `then` with the resolved council, or replies with why it could not be resolved. */
async function withCouncil(
  ref: string | undefined,
  turn: Turn,
  then: (council: CouncilBrief) => Promise<AssistantTurn>,
): Promise<AssistantTurn> {
  const found = findCouncil(ref, turn.input);
  return found.ok ? then(found.council) : turn.reply(found.reply);
}

async function proposeEdit(
  turn: Turn,
  council: CouncilBrief,
  summary: string,
  edits: readonly unknown[],
): Promise<AssistantTurn> {
  const outcome = await turn.call('propose_council_edit', {
    councilId: council.id,
    edits,
    summary,
  });
  return turn.reply(proposalReply(outcome));
}

const handlers: Record<RuleIntent, IntentHandler> = {
  help: (_match, turn) => Promise.resolve(turn.reply(HELP_TEXT)),

  list_councils: async (_match, turn) => {
    const outcome = await turn.call('list_councils', {});
    return turn.reply(`${outcome.observation}\nSay “show council X” to see one in detail.`);
  },

  list_sessions: async (_match, turn) => {
    const outcome = await turn.call('list_sessions', {});
    return turn.reply(outcome.observation);
  },

  show_council: (match, turn) =>
    withCouncil(match[1], turn, async (council) => {
      const outcome = await turn.call('get_council', { councilId: council.id });
      return turn.reply(outcome.ok ? outcome.observation : proposalReply(outcome));
    }),

  create_council: async (match, turn) => {
    const name = unquote(match[1] ?? '');
    const members = splitList(match[2] ?? '');
    if (members.length < MIN_AGENTS) {
      return turn.reply(
        `Who should sit on “${name}”? A council needs at least ${MIN_AGENTS} members. For example: “create a council called ${name} with members Legal, Finance and Operations”.`,
      );
    }
    const outcome = await turn.call('propose_council', {
      council: { name, members: members.map((member) => defaultMemberInput(member)) },
    });
    return turn.reply(proposalReply(outcome));
  },

  add_member: (match, turn) => {
    const memberName = unquote(match[1] ?? '');
    const subAgents = splitList(match[3] ?? '');
    return withCouncil(match[2], turn, (council) =>
      proposeEdit(
        turn,
        council,
        `Add member “${memberName}” to “${council.name}”${subAgents.length > 0 ? ` with sub-agents ${listForHumans(subAgents)}` : ''}`,
        [{ op: 'add_member', member: defaultMemberInput(memberName, subAgents) }],
      ),
    );
  },

  add_sub_agent: (match, turn) => {
    const subName = unquote(match[1] ?? '');
    const memberRef = unquote(match[2] ?? '');
    return withCouncil(match[3], turn, (council) =>
      proposeEdit(
        turn,
        council,
        `Add sub-agent “${subName}” to ${memberRef} in “${council.name}”`,
        [{ op: 'add_sub_agent', memberId: memberRef, subAgent: namedSubAgent(memberRef, subName) }],
      ),
    );
  },

  remove_sub_agent: (match, turn) => {
    const subName = unquote(match[1] ?? '');
    const memberRef = unquote(match[2] ?? '');
    return withCouncil(match[3], turn, (council) =>
      proposeEdit(
        turn,
        council,
        `Remove sub-agent “${subName}” from ${memberRef} in “${council.name}”`,
        [{ op: 'remove_sub_agent', memberId: memberRef, subAgentId: subName }],
      ),
    );
  },

  remove_member: (match, turn) => {
    const memberRef = unquote(match[1] ?? '');
    return withCouncil(match[2], turn, (council) =>
      proposeEdit(turn, council, `Remove “${memberRef}” from “${council.name}”`, [
        { op: 'remove_member', memberId: memberRef },
      ]),
    );
  },

  rename_council: (match, turn) => {
    const name = unquote(match[2] ?? '');
    return withCouncil(match[1], turn, (council) =>
      proposeEdit(turn, council, `Rename “${council.name}” to “${name}”`, [
        { op: 'rename_council', name },
      ]),
    );
  },

  delete_council: (match, turn) =>
    withCouncil(match[1], turn, async (council) => {
      const outcome = await turn.call('propose_council_delete', { councilId: council.id });
      return turn.reply(proposalReply(outcome));
    }),

  start_session: (match, turn) => {
    // Two shapes: "start a <mode> with X about P" and "<verb> P with X".
    const [, word = '', second = '', third = ''] = match;
    const mode = MODE_WORDS[word.toLowerCase()] ?? 'problem';
    const verbFirst = /^(?:debate|analy[sz]e|plan)\b/i.test(match.input);
    const councilRef = verbFirst ? third : second;
    const prompt = unquote(verbFirst ? second : third);
    return withCouncil(councilRef, turn, async (council) => {
      const outcome = await turn.call('propose_session', { councilId: council.id, mode, prompt });
      return turn.reply(proposalReply(outcome));
    });
  },

  explain: async (match, turn) => {
    const outcome = await turn.call('explain', { topic: clip(match[0], 200) });
    return turn.reply(outcome.observation.replace(/^## /gm, ''));
  },
};

/** The first phrase that matches `text`, with its captures. */
export function matchRule(text: string): { intent: RuleIntent; match: RegExpExecArray } | null {
  const command = normalizeCommand(text);
  for (const phrase of RULE_PHRASES) {
    for (const pattern of phrase.patterns) {
      const match = pattern.exec(command);
      if (match) return { intent: phrase.intent, match };
    }
  }
  return null;
}

export class RuleAssistantBrain implements AssistantBrain {
  readonly kind = 'rules' as const;
  readonly provider = 'mock';
  readonly model = null;

  async run(input: AssistantBrainInput): Promise<AssistantTurn> {
    const trace: AssistantToolTrace[] = [];
    let proposal: AssistantTurn['proposal'] = null;
    const turn: Turn = {
      input,
      trace,
      call: async (tool, args) => {
        const outcome = await input.tools.run(tool, args);
        trace.push(toTrace(outcome));
        if (outcome.ok && outcome.proposal) proposal = outcome.proposal;
        return outcome;
      },
      reply: (text) => ({ text, trace, proposal }),
    };
    const rule = matchRule(input.text);
    if (!rule) return turn.reply(notUnderstood(normalizeCommand(input.text)));
    return handlers[rule.intent](rule.match, turn);
  }
}
