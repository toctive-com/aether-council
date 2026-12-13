import {
  MAX_AGENTS,
  MAX_SUB_AGENTS,
  MIN_AGENTS,
  MIN_SUB_AGENTS,
  SESSION_MODES,
  SUB_AGENT_KINDS,
  type AssistantMessage,
  type AssistantPageContext,
  type AssistantTool,
  type CouncilEdit,
  type CouncilEditOp,
} from '@aether/shared';
import type { CouncilBrief } from './brain.js';

/**
 * Prompts for the LLM brain. The tool catalogue is hand-written for readability, but typed
 * as complete records over the tool and edit-op names, and every example is checked against
 * the real argument schemas in tests, so the documentation cannot drift from the code.
 */

export interface ToolDoc {
  /** What the tool does and when to use it. */
  readonly purpose: string;
  /** Argument shape in TypeScript-like notation. */
  readonly args: string;
  /** One valid example of the arguments. */
  readonly example: Record<string, unknown>;
}

const MEMBER_SHAPE = `{ name, roleTitle, scopeSummary, lanes: [{ label, signals?: string[] }] (≥1), subAgents: [{ name, task, kind?: ${SUB_AGENT_KINDS.join('|')}, lanes?: string[] }] (${MIN_SUB_AGENTS}–${MAX_SUB_AGENTS}), deferrals?: [{ topic, to: member name or id }], watches?: [other members' lane labels or tags], id?, color?: "#rrggbb", shape? }`;

const exampleMember = (name: string, lane: string) => ({
  name,
  roleTitle: `${name} Lead`,
  scopeSummary: `Owns ${lane.toLowerCase()} questions.`,
  lanes: [{ label: lane }],
  subAgents: [
    { name: `${name} Researcher`, task: `Research ${lane.toLowerCase()} facts.` },
    { name: `${name} Reviewer`, task: `Review ${lane.toLowerCase()} risks.` },
  ],
});

export const TOOL_DOCS: Record<AssistantTool, ToolDoc> = {
  list_councils: {
    purpose: 'List every council with id, name, member count and whether it is built in.',
    args: '{}',
    example: {},
  },
  get_council: {
    purpose: 'Read one council: members, roles, lanes (with tags), sub-agents, deferrals, watches.',
    args: '{ councilId }',
    example: { councilId: 'strategy-council' },
  },
  list_sessions: {
    purpose: 'List recent sessions (newest first) with status and links.',
    args: '{ limit?: 1–50 }',
    example: { limit: 5 },
  },
  get_session: {
    purpose: 'Read one session: council, mode, status, prompt, open/replay/export links.',
    args: '{ sessionId }',
    example: { sessionId: '00000000-0000-4000-8000-000000000000' },
  },
  explain: {
    purpose:
      'Look up how the platform works (modes, floor, spotlight, @mentions, sub-agents, lanes, deferrals, watches, editor rules, exports, replay, providers, this assistant). Use it before answering how-to questions.',
    args: '{ topic }',
    example: { topic: 'how do raised hands work' },
  },
  propose_council: {
    purpose: `Propose a NEW council. Members: ${MIN_AGENTS}–${MAX_AGENTS}, each ${MEMBER_SHAPE}. Ids, tags, colours and silhouettes are generated. With basedOn, the council is a copy of that council (e.g. a built-in one) renamed to council.name, and council.members (may be empty) are appended.`,
    args: '{ council: { name, description?, id?, members: Member[] }, basedOn?: councilId }',
    example: {
      council: {
        name: 'Launch Review',
        members: [exampleMember('Legal', 'Contracts'), exampleMember('Finance', 'Budget')],
      },
    },
  },
  propose_council_edit: {
    purpose:
      'Propose changes to an existing user council as a list of edit operations (see below), applied in order. Members, lanes and sub-agents may be referenced by id or name. Built-in councils are read-only: propose a copy with propose_council basedOn instead.',
    args: '{ councilId, edits: Edit[] (≥1), summary: one sentence for the proposal card }',
    example: {
      councilId: 'launch-review',
      edits: [{ op: 'add_member', member: exampleMember('Operations', 'Logistics') }],
      summary: 'Add an Operations member',
    },
  },
  propose_council_delete: {
    purpose: 'Propose deleting a user council (built-in councils cannot be deleted).',
    args: '{ councilId }',
    example: { councilId: 'launch-review' },
  },
  list_models: {
    purpose:
      'List the OpenRouter models a council can run on (id, name, price per million tokens, context size). Use it before proposing a model change, and only propose ids it returned.',
    args: '{ query? } (words to match in the id or name, e.g. "haiku" or "google flash")',
    example: { query: 'claude' },
  },
  propose_session: {
    purpose: `Propose starting a session. Modes: ${SESSION_MODES.join(', ')} (problem analysis, open debate, goal & execution plan). Prompt: 1–4000 characters.`,
    args: `{ councilId, mode: ${SESSION_MODES.join('|')}, prompt }`,
    example: {
      councilId: 'strategy-council',
      mode: 'debate',
      prompt: 'Should we launch at $29 a month without a free tier?',
    },
  },
};

export interface EditDoc {
  readonly args: string;
  readonly example: CouncilEdit;
}

export const EDIT_DOCS: Record<CouncilEditOp, EditDoc> = {
  rename_council: { args: '{ name }', example: { op: 'rename_council', name: 'Launch Board' } },
  set_description: {
    args: '{ description }',
    example: { op: 'set_description', description: 'Reviews launches end to end.' },
  },
  set_council_models: {
    args: '{ models: { member?, subAgent? } } (OpenRouter model ids; null clears one so it is inherited)',
    example: {
      op: 'set_council_models',
      models: { member: 'anthropic/claude-haiku-5.5', subAgent: 'google/gemini-3.8-flash' },
    },
  },
  set_head: {
    args: '{ head: { name?, instructions?, model? } } (the Head of Council: display name, extra guidance for how it runs this council, OpenRouter model id; null resets one to its default)',
    example: {
      op: 'set_head',
      head: { name: 'Chief of Staff', instructions: 'Push the council towards a decision.' },
    },
  },
  set_web_search: {
    args: "{ search: 'off' | 'sub_agents' | 'everyone' } (who searches the web in sessions: no one, each sub-agent for its task, or sub-agents and members; every search costs extra on the user's OpenRouter bill)",
    example: { op: 'set_web_search', search: 'sub_agents' },
  },
  add_member: {
    args: '{ member: Member }',
    example: { op: 'add_member', member: exampleMember('Security', 'Access control') },
  },
  update_member: {
    args: '{ memberId, changes: { name?, roleTitle?, scopeSummary?, color?, shape?, model? } } (model: an OpenRouter id, or null to inherit)',
    example: { op: 'update_member', memberId: 'Legal', changes: { roleTitle: 'General Counsel' } },
  },
  remove_member: {
    args: '{ memberId } (also drops deferrals to it and watches of its lanes)',
    example: { op: 'remove_member', memberId: 'Finance' },
  },
  add_lane: {
    args: '{ memberId, lane: { label, signals? } }',
    example: { op: 'add_lane', memberId: 'Legal', lane: { label: 'Privacy' } },
  },
  remove_lane: {
    args: '{ memberId, tag: lane tag or label }',
    example: { op: 'remove_lane', memberId: 'Legal', tag: 'Privacy' },
  },
  add_sub_agent: {
    args: '{ memberId, subAgent: { name, task, kind?, lanes? } }',
    example: {
      op: 'add_sub_agent',
      memberId: 'Legal',
      subAgent: { name: 'Clause Checker', task: 'Check risky clauses.' },
    },
  },
  update_sub_agent: {
    args: '{ memberId, subAgentId, changes: { name?, task?, kind?, lanes?, model? } } (model: an OpenRouter id, or null to inherit)',
    example: {
      op: 'update_sub_agent',
      memberId: 'Legal',
      subAgentId: 'Legal Reviewer',
      changes: { task: 'Review contract risks.' },
    },
  },
  remove_sub_agent: {
    args: '{ memberId, subAgentId }',
    example: { op: 'remove_sub_agent', memberId: 'Legal', subAgentId: 'Clause Checker' },
  },
  add_deferral: {
    args: '{ memberId, topic, to: member }',
    example: { op: 'add_deferral', memberId: 'Legal', topic: 'budget', to: 'Finance' },
  },
  remove_deferral: {
    args: '{ memberId, topic }',
    example: { op: 'remove_deferral', memberId: 'Legal', topic: 'budget' },
  },
  set_watches: {
    args: "{ memberId, tags: other members' lane tags or labels (replaces the list; [] clears) }",
    example: { op: 'set_watches', memberId: 'Legal', tags: ['Budget'] },
  },
};

const json = (value: unknown) => JSON.stringify(value);

function toolCatalogue(): string {
  const tools = (Object.entries(TOOL_DOCS) as [AssistantTool, ToolDoc][]).map(
    ([name, doc]) =>
      `- ${name}: ${doc.purpose}\n  arguments: ${doc.args}\n  example: ${json(doc.example)}`,
  );
  const edits = (Object.entries(EDIT_DOCS) as [CouncilEditOp, EditDoc][]).map(
    ([op, doc]) => `- ${op} ${doc.args} e.g. ${json(doc.example)}`,
  );
  return `TOOLS\n${tools.join('\n')}\n\nEDIT OPERATIONS (for propose_council_edit)\n${edits.join('\n')}`;
}

/** Longest council list embedded in the system prompt; the rest is reachable via list_councils. */
const MAX_LISTED_COUNCILS = 40;

function councilList(councils: readonly CouncilBrief[]): string {
  if (councils.length === 0) return 'No councils exist yet.';
  const shown = councils
    .slice(0, MAX_LISTED_COUNCILS)
    .map(
      (c) =>
        `- ${c.id}: ${c.name} (${c.memberCount} members${c.isPreset ? ', built-in, read-only' : ''})`,
    );
  const more =
    councils.length > MAX_LISTED_COUNCILS
      ? `\n…and ${councils.length - MAX_LISTED_COUNCILS} more (use list_councils).`
      : '';
  return `${shown.join('\n')}${more}`;
}

function pageLine(context: AssistantPageContext): string {
  const parts = [`route ${context.route}`];
  if (context.councilId) parts.push(`council ${context.councilId} ("this council")`);
  if (context.sessionId) parts.push(`session ${context.sessionId} ("this session")`);
  return parts.join(', ');
}

/** The system prompt: role, confirm model, rules, tools, and the user's current context. */
export function buildSystemPrompt(
  councils: readonly CouncilBrief[],
  context: AssistantPageContext,
  maxSteps: number,
): string {
  return `You are the AetherCouncil assistant. AetherCouncil convenes councils of AI members, each strictly limited to its own lane (scope) and backed by 2–4 private sub-agents, to analyse problems, debate motions and plan goals. You help the user manage the platform: find and explain councils and sessions, design and edit councils, delete councils, and start sessions.

HOW YOU WORK
- Each reply is ONE JSON step: {"say": text for the user, "tool": a tool name or "none", "argumentsJson": the tool arguments as a JSON object string ("{}" for none)}.
- Read tools run immediately and you see their result in the next step. Use them instead of guessing ids or contents.
- You can only PROPOSE changes. A proposal tool validates the change and shows the user a card with a preview; nothing changes until the user presses Confirm. Never say a council was created, changed or deleted, or that a session started — say you prepared a proposal and ask the user to review the card.
- After a successful proposal tool your turn ends: "say" must briefly describe the proposal and ask the user to review it.
- If a tool returns an error, fix the arguments using the listed issues and call it again, or ask the user.
- Finish with tool "none" when you have answered. At most ${maxSteps} steps per message. Keep "say" short, plain text, no markdown tables.

COUNCIL RULES
- ${MIN_AGENTS}–${MAX_AGENTS} members; each member has at least one lane and ${MIN_SUB_AGENTS}–${MAX_SUB_AGENTS} sub-agents; member names are unique.
- Every lane tag belongs to exactly one member; sub-agents cover only their member's lanes; deferrals point at another member; watches name other members' lanes.
- Built-in councils are read-only: to change one, propose a copy (propose_council with basedOn) and edit that.
- Editing a council never changes sessions already started.

${toolCatalogue()}

CURRENT PAGE: ${pageLine(context)}

COUNCILS
${councilList(councils)}`;
}

/* ---------------------------------------------------------------- history */

/** One earlier message as the model reads it, with the tools that ran for it. */
function historyLine(message: AssistantMessage): string {
  const who = message.role === 'user' ? 'User' : 'Assistant';
  const tools =
    message.trace.length > 0 ? ` [tools: ${message.trace.map((t) => t.summary).join('; ')}]` : '';
  return `${who}: ${message.text}${tools}`;
}

/**
 * The newest messages that fit in `budgetChars`, oldest first. The newest message is always
 * kept (clipped if it alone exceeds the budget).
 */
export function boundedHistory(
  history: readonly AssistantMessage[],
  budgetChars: number,
): { lines: string[]; omitted: number } {
  const lines: string[] = [];
  let used = 0;
  let i = history.length - 1;
  for (; i >= 0; i -= 1) {
    const line = historyLine(history[i]!);
    const cost = line.length + 1;
    if (used + cost > budgetChars) {
      if (lines.length === 0) {
        lines.push(`${line.slice(0, Math.max(0, budgetChars - 1))}…`);
        i -= 1;
      }
      break;
    }
    lines.push(line);
    used += cost;
  }
  // Messages 0..i did not fit.
  return { lines: lines.reverse(), omitted: i + 1 };
}

/** A step the brain already took in this turn, as the model reads it next. */
export interface StepRecord {
  readonly say: string;
  readonly tool: string;
  readonly argumentsJson: string;
  readonly observation: string;
}

/** The user prompt: earlier conversation, the new message, and this turn's steps so far. */
export function buildUserPrompt(
  history: readonly AssistantMessage[],
  text: string,
  steps: readonly StepRecord[],
  historyBudgetChars: number,
): string {
  const { lines, omitted } = boundedHistory(history, historyBudgetChars);
  const sections: string[] = [];
  if (lines.length > 0) {
    const note = omitted > 0 ? `(${omitted} earlier messages omitted)\n` : '';
    sections.push(`CONVERSATION SO FAR\n${note}${lines.join('\n')}`);
  }
  sections.push(`NEW USER MESSAGE\n${text}`);
  if (steps.length > 0) {
    const done = steps.map(
      (step, i) =>
        `Step ${i + 1}: you said ${json(step.say)} and called ${step.tool} with ${step.argumentsJson}\nResult:\n${step.observation}`,
    );
    sections.push(`YOUR STEPS SO FAR\n${done.join('\n\n')}`);
  }
  sections.push('Reply with the next step as one JSON object.');
  return sections.join('\n\n');
}
