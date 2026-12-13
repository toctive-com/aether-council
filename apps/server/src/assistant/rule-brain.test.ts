import {
  AssistantProposalSchema,
  DEMO_COMMANDS,
  NewMemberInputSchema,
  buildMember,
  findPresetCouncil,
  type AssistantPageContext,
} from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { FakeWorld, record, userCouncil } from '../../test/assistant-fixtures.js';
import { REVIEW_HINT } from './brain.js';
import {
  HELP_TEXT,
  RULE_PHRASES,
  RuleAssistantBrain,
  defaultMemberInput,
  matchRule,
  normalizeCommand,
  splitList,
  type RuleIntent,
} from './rule-brain.js';

const brain = new RuleAssistantBrain();
const ON_MY_COUNCIL: AssistantPageContext = {
  route: '/councils/my-council',
  councilId: 'my-council',
};

async function say(text: string, context: AssistantPageContext = { route: '/' }) {
  const world = new FakeWorld();
  const turn = await brain.run(world.input(text, context));
  return { world, turn, proposal: world.proposals[0] ?? null };
}

describe('phrase set', () => {
  it('covers exactly the intents of the shared demo command list, with its examples', () => {
    expect(new Set(RULE_PHRASES.map((p) => p.intent))).toEqual(
      new Set(DEMO_COMMANDS.map((c) => c.intent)),
    );
    expect(RULE_PHRASES).toHaveLength(DEMO_COMMANDS.length);
    for (const phrase of RULE_PHRASES) {
      expect(phrase.patterns.length, phrase.intent).toBeGreaterThan(0);
      expect(phrase.examples).toEqual(
        DEMO_COMMANDS.find((c) => c.intent === phrase.intent)?.examples,
      );
    }
  });

  it('every documented example matches its own intent', () => {
    const concrete = (example: string) =>
      example
        .replace(/\bX\b/g, 'My Council')
        .replace(/\bY\b/g, 'Legal')
        .replace(/\bZ\b/g, 'Other')
        .replace(/\bS\b/g, 'Checker')
        .replace(/\bP\b/g, 'pricing');
    for (const phrase of RULE_PHRASES) {
      for (const example of phrase.examples) {
        expect(matchRule(concrete(example))?.intent, example).toBe(phrase.intent);
      }
    }
  });

  it.each<[string, RuleIntent | null]>([
    ['Help!', 'help'],
    ['what can you do?', 'help'],
    ['Show me all councils.', 'list_councils'],
    ['which councils do I have', 'list_councils'],
    ['show recent sessions', 'list_sessions'],
    ['What’s in “Strategy Council”?', 'show_council'],
    ['describe this council', 'show_council'],
    ['who is on the strategy council', 'show_council'],
    ['Make a new council named "Ops Board" with Legal and Finance', 'create_council'],
    ['add another sub-agent Clause Checker to Legal', 'add_sub_agent'],
    ['add a new member called Legal', 'add_member'],
    ['delete sub-agent Checker from Legal in X', 'remove_sub_agent'],
    ['remove member Legal', 'remove_member'],
    ['rename the council X to Y', 'rename_council'],
    ['show models', 'list_models'],
    ['list models with claude', 'list_models'],
    ['which models can I use', 'list_models'],
    ['use model a/b for the sub-agents of X', 'set_model'],
    ['use model a/b for the head of X', 'set_model'],
    ['set the model a/b for head of council in X', 'set_model'],
    ['set the model a/b for Legal in X', 'set_model'],
    ['switch to model a/b for this council', 'set_model'],
    ['turn on the web search for X', 'set_web_search'],
    ['switch off web search in X', 'set_web_search'],
    ['let subagents search the web in X', 'set_web_search'],
    ['delete the council Launch Review', 'delete_council'],
    ['run a goal plan with strategy about launching in March', 'start_session'],
    ['convene a problem analysis session using strategy on churn', 'start_session'],
    ['analyse churn with strategy', 'start_session'],
    ['plan the launch with strategy', 'start_session'],
    ['how does the floor work?', 'explain'],
    ["why can't I edit a preset", 'explain'],
    ['make me a sandwich', null],
    ['', null],
  ])('%j → %s', (text, intent) => {
    expect(matchRule(text)?.intent ?? null).toBe(intent);
  });

  it('normalises quotes, whitespace and trailing punctuation', () => {
    expect(normalizeCommand('  rename   “A”  to ‘B’ !? ')).toBe('rename "A" to \'B\'');
    expect(splitList('A, B and C')).toEqual(['A', 'B', 'C']);
    expect(splitList('"A" & \'B\', and C')).toEqual(['A', 'B', 'C']);
  });
});

describe('default members', () => {
  it('builds a valid member with a lane from its name and two check sub-agents', () => {
    const input = defaultMemberInput('Legal');
    expect(NewMemberInputSchema.parse(input)).toEqual(input);
    expect(input.lanes).toEqual([{ label: 'Legal' }]);
    expect(input.subAgents).toEqual([
      expect.objectContaining({ name: 'Legal Researcher', kind: 'check' }),
      expect.objectContaining({ name: 'Legal Reviewer', kind: 'check' }),
    ]);
    const built = buildMember(input, structuredClone(findPresetCouncil('strategy-council')!));
    expect(built.ok).toBe(true);
  });

  it('uses named sub-agents, tops up a single one, and keeps long names within limits', () => {
    expect(defaultMemberInput('Ops', ['A', 'B', 'C']).subAgents.map((s) => s.name)).toEqual([
      'A',
      'B',
      'C',
    ]);
    expect(defaultMemberInput('Ops', ['Planner']).subAgents.map((s) => s.name)).toEqual([
      'Planner',
      'Ops Researcher',
    ]);
    const long = defaultMemberInput('x'.repeat(80));
    expect(NewMemberInputSchema.safeParse(long).success).toBe(true);
  });
});

describe('RuleAssistantBrain', () => {
  it('help lists every example', async () => {
    const { turn } = await say('help');
    expect(turn.text).toBe(HELP_TEXT);
    for (const phrase of RULE_PHRASES) {
      for (const example of phrase.examples) expect(turn.text).toContain(example);
    }
    expect(turn.trace).toEqual([]);
  });

  it('unknown requests get an honest reply with examples, and no tools run', async () => {
    const { turn } = await say('make me a sandwich');
    expect(turn.text).toMatch(/^Sorry, I didn't understand “make me a sandwich”/);
    expect(turn.text).toContain('create a council called X');
    expect(turn.trace).toEqual([]);
    expect(turn.proposal).toBeNull();
  });

  it('list councils / list sessions run the read tools', async () => {
    const councils = await say('list councils');
    expect(councils.turn.text).toContain('strategy-council · Strategy Council');
    expect(councils.turn.trace).toEqual([
      { tool: 'list_councils', ok: true, summary: 'Listed 4 councils' },
    ]);
    const sessions = await say('recent sessions');
    expect(sessions.turn.trace[0]?.tool).toBe('list_sessions');
    expect(sessions.turn.text).toContain('/replay');
  });

  it.each([
    ['show council strategy', 'Strategy Council (strategy-council)'],
    ["what's in Strategy Council?", 'Strategy Council (strategy-council)'],
    ['show council "programming-council"', 'Programming Council (programming-council)'],
  ])('%j describes the council', async (text, heading) => {
    const { turn } = await say(text);
    expect(turn.text.startsWith(heading)).toBe(true);
    expect(turn.trace[0]).toMatchObject({ tool: 'get_council', ok: true });
  });

  it('"this council" and "it" use the page context, and ask when there is none', async () => {
    const here = await say("what's in this council", ON_MY_COUNCIL);
    expect(here.turn.text.startsWith('My Council (my-council)')).toBe(true);
    const it = await say('show it', ON_MY_COUNCIL);
    expect(it.turn.text.startsWith('My Council (my-council)')).toBe(true);
    const nowhere = await say("what's in this council");
    expect(nowhere.turn.text).toMatch(/^Which council do you mean\?/);
    expect(nowhere.turn.trace).toEqual([]);
  });

  it('unknown councils are named back with the real ones', async () => {
    const { turn } = await say('show council Atlantis');
    expect(turn.text).toBe(
      "I couldn't find a council called “Atlantis”. Your councils: Strategy Council, Programming Council, Design Council, My Council.",
    );
  });

  it('create a council called X with members A, B and C → a valid create proposal', async () => {
    const { turn, proposal } = await say(
      'Create a council called "Launch Review" with members Legal, Finance and Operations.',
    );
    expect(AssistantProposalSchema.parse(proposal).kind).toBe('create_council');
    expect(proposal?.after?.name).toBe('Launch Review');
    expect(proposal?.after?.agents.map((a) => a.name)).toEqual(['Legal', 'Finance', 'Operations']);
    expect(proposal?.after?.agents[0]?.subAgents.map((s) => s.name)).toEqual([
      'Legal Researcher',
      'Legal Reviewer',
    ]);
    expect(turn.proposal).toBe(proposal);
    expect(turn.text).toContain('Create council “Launch Review” with 3 members');
    expect(turn.text).toContain(REVIEW_HINT);
    expect(turn.trace).toEqual([
      {
        tool: 'propose_council',
        ok: true,
        summary: 'Proposed: Create council “Launch Review” with 3 members',
      },
    ]);
  });

  it('asks for members when fewer than two are given', async () => {
    for (const text of [
      'create a council called Solo',
      'create a council called Solo with Legal',
    ]) {
      const { turn, world } = await say(text);
      expect(turn.text).toMatch(/^Who should sit on “Solo”\? A council needs at least 2 members/);
      expect(world.proposals).toEqual([]);
    }
  });

  it('add a member Y to X with sub-agents A and B', async () => {
    const { turn, proposal } = await say(
      'add a member Legal to My Council with sub-agents Contract Reviewer and Privacy Checker',
    );
    expect(proposal?.kind).toBe('edit_council');
    expect(proposal?.summary).toBe(
      'Add member “Legal” to “My Council” with sub-agents Contract Reviewer, Privacy Checker',
    );
    const legal = proposal?.after?.agents.find((a) => a.name === 'Legal');
    expect(legal?.subAgents.map((s) => s.name)).toEqual(['Contract Reviewer', 'Privacy Checker']);
    expect(turn.text).toContain(REVIEW_HINT);
  });

  it('list models (optionally matching words)', async () => {
    const { turn } = await say('list models matching haiku');
    expect(turn.text).toContain('anthropic/claude-haiku-5.5');
    expect(turn.text).not.toContain('gemini');
    expect(turn.text).toContain('use model M for X');
  });

  it('use model M for the members, the sub-agents or one member of a council', async () => {
    const members = await say('use model anthropic/claude-haiku-5.5 for my council');
    expect(members.proposal?.summary).toBe(
      'Use anthropic/claude-haiku-5.5 for the members of “My Council”',
    );
    expect(members.proposal?.after?.models).toEqual({ member: 'anthropic/claude-haiku-5.5' });

    const subs = await say(
      'use model google/gemini-3.8-flash for sub-agents in this council',
      ON_MY_COUNCIL,
    );
    expect(subs.proposal?.after?.models).toEqual({ subAgent: 'google/gemini-3.8-flash' });

    const one = await say('use model google/gemini-3.8-flash for economics in my council');
    expect(one.proposal?.after?.agents.find((a) => a.id === 'economics')?.model).toBe(
      'google/gemini-3.8-flash',
    );
    expect(one.proposal?.diff?.membersChanged[0]?.fields).toEqual([
      { field: 'model', before: null, after: 'google/gemini-3.8-flash' },
    ]);
  });

  it('use model M for the head of a council', async () => {
    const head = await say('use model anthropic/claude-haiku-5.5 for the head of my council');
    expect(head.proposal?.summary).toBe(
      'Use anthropic/claude-haiku-5.5 for the Head of Council of “My Council”',
    );
    expect(head.proposal?.after?.head).toEqual({ model: 'anthropic/claude-haiku-5.5' });
    expect(head.proposal?.diff?.fields).toEqual([
      { field: 'headModel', before: null, after: 'anthropic/claude-haiku-5.5' },
    ]);
  });

  it('turns web search on, for members too, and off', async () => {
    const on = await say('turn on web search for my council');
    expect(on.proposal?.summary).toBe('Let sub-agents search the web in “My Council”');
    expect(on.proposal?.after?.web).toEqual({ search: 'sub_agents' });
    expect(on.proposal?.diff?.fields).toEqual([
      { field: 'webSearch', before: null, after: 'Sub-agents search' },
    ]);
    const all = await say('let members search the web in my council');
    expect(all.proposal?.after?.web).toEqual({ search: 'everyone' });
  });

  it('"default" clears a model; unknown models are refused before proposing', async () => {
    const council = userCouncil();
    council.models = { member: 'anthropic/claude-haiku-5.5' };
    const world = new FakeWorld({ councils: [record(council)] });
    await brain.run(world.input('use model default for my council', { route: '/' }));
    expect(world.proposals[0]?.summary).toBe(
      'Use the default model for the members of “My Council”',
    );
    expect(world.proposals[0]?.after?.models).toBeUndefined();

    // Nothing to clear: no proposal, and the reply says why.
    const unchanged = await say('use model default for my council');
    expect(unchanged.proposal).toBeNull();
    expect(unchanged.turn.text).toContain("I couldn't prepare that.");

    const unknown = await say('use model vendor/nonexistent for my council');
    expect(unknown.proposal).toBeNull();
    expect(unknown.turn.text).toContain("I don't know the model “vendor/nonexistent”");
  });

  it('add member Y without a council uses the page context', async () => {
    const { proposal } = await say('add member Legal', ON_MY_COUNCIL);
    expect(proposal?.councilId).toBe('my-council');
    expect(proposal?.after?.agents.at(-1)?.subAgents.map((s) => s.name)).toEqual([
      'Legal Researcher',
      'Legal Reviewer',
    ]);
    const lost = await say('add member Legal');
    expect(lost.turn.text).toMatch(/^Which council do you mean\?/);
  });

  it('remove Y from X', async () => {
    const { proposal } = await say("remove Devil's Advocate from my council");
    expect(proposal?.summary).toBe("Remove “Devil's Advocate” from “My Council”");
    expect(proposal?.after?.agents).toHaveLength(5);
    const { proposal: here } = await say('remove member economics', ON_MY_COUNCIL);
    expect(here?.diff?.membersRemoved.map((m) => m.id)).toEqual(['economics']);
  });

  it('rename X to Y (and "rename it to Y" on a council page)', async () => {
    const { proposal } = await say('rename My Council to "Board of Advisors"');
    expect(proposal?.after?.name).toBe('Board of Advisors');
    expect(proposal?.summary).toBe('Rename “My Council” to “Board of Advisors”');
    const { proposal: it } = await say('rename it to Board', ON_MY_COUNCIL);
    expect(it?.after?.name).toBe('Board');
  });

  it('add sub-agent S to Y in X, and remove sub-agent S from Y in X', async () => {
    const added = await say('add sub-agent Clause Checker to Security & Risk in My Council');
    const security = added.proposal?.after?.agents.find((a) => a.id === 'security');
    expect(security?.subAgents.map((s) => s.name)).toContain('Clause Checker');

    const removed = await say(
      'remove sub-agent Threat Modeler from security in this council',
      ON_MY_COUNCIL,
    );
    const after = removed.proposal?.after?.agents.find((a) => a.id === 'security');
    expect(after?.subAgents.map((s) => s.id)).not.toContain('threat-modeler');
  });

  it('delete (council) X', async () => {
    const { proposal, turn } = await say('delete council My Council');
    expect(proposal?.kind).toBe('delete_council');
    expect(turn.text).toContain('Delete council “My Council”');
    const { proposal: short } = await say('delete my-council');
    expect(short?.kind).toBe('delete_council');
  });

  it('start a problem|debate|goal session with X about P, and debate P with X', async () => {
    const cases: [string, string, string][] = [
      ['start a debate with strategy about pricing tiers', 'debate', 'pricing tiers'],
      ['start a problem session with Strategy Council about churn', 'problem', 'churn'],
      ['start a goal with strategy about launch by March', 'goal', 'launch by March'],
      [
        'debate whether to ship with feature flags with strategy',
        'debate',
        'whether to ship with feature flags',
      ],
    ];
    for (const [text, mode, prompt] of cases) {
      const { proposal } = await say(text);
      expect(proposal?.kind, text).toBe('start_session');
      expect(proposal?.session, text).toEqual({ councilId: 'strategy-council', mode, prompt });
    }
  });

  it('what is / how do / explain → explain from the knowledge module', async () => {
    const { turn } = await say('what is spotlight mode?');
    expect(turn.trace[0]).toMatchObject({ tool: 'explain', ok: true });
    expect(turn.text).toContain('Spotlight / Discuss 1-on-1');
    expect(turn.text).not.toContain('## ');
  });

  it('refuses edits to presets and explains how to copy, without a proposal', async () => {
    const { turn, proposal } = await say('rename strategy council to Mine');
    expect(proposal).toBeNull();
    expect(turn.text).toMatch(
      /^I couldn't prepare that\. "Strategy Council" is a built-in council/,
    );
    expect(turn.trace).toEqual([
      expect.objectContaining({ tool: 'propose_council_edit', ok: false }),
    ]);
  });

  it('reports validation failures in plain language', async () => {
    const { turn, proposal } = await say('add member Security & Risk to my council');
    expect(proposal).toBeNull();
    expect(turn.text).toContain("I couldn't prepare that.");
    expect(turn.text).toContain('already exists; names must be unique');
  });
});
