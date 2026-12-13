import {
  AssistantProposalSchema,
  MAX_AGENTS,
  type AssistantTool,
  type NewMemberInput,
} from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { FakeWorld, SAMPLE_SESSION, record, userCouncil } from '../../test/assistant-fixtures.js';
import { runAssistantTool, type ToolFailure, type ToolOutcome, type ToolSuccess } from './tools.js';

const member = (
  name: string,
  subs = [`${name} Researcher`, `${name} Reviewer`],
): NewMemberInput => ({
  name,
  roleTitle: `${name} Lead`,
  scopeSummary: `Owns ${name}.`,
  lanes: [{ label: name }],
  subAgents: subs.map((sub) => ({ name: sub, task: `Help with ${name}.` })),
});

function ok(outcome: ToolOutcome): ToolSuccess {
  if (!outcome.ok) throw new Error(`Expected success, got: ${outcome.observation}`);
  return outcome;
}

function failed(outcome: ToolOutcome): ToolFailure {
  if (outcome.ok) throw new Error(`Expected failure, got: ${outcome.observation}`);
  return outcome;
}

const run = (world: FakeWorld, tool: AssistantTool, args: unknown) =>
  runAssistantTool(tool, args, world.context);

describe('read tools', () => {
  it('list_councils lists every council with member counts and marks presets', async () => {
    const world = new FakeWorld();
    const out = ok(await run(world, 'list_councils', {}));
    expect(out.summary).toBe('Listed 4 councils');
    expect(out.observation).toContain(
      '- strategy-council · Strategy Council · 6 members · built-in (read-only)',
    );
    expect(out.observation).toContain('- my-council · My Council · 6 members');
    expect(out.observation).not.toContain('my-council · My Council · 6 members · built-in');
    expect(out.proposal).toBeNull();
  });

  it('get_council describes members, lanes, sub-agents, deferrals, watches and links', async () => {
    const out = ok(await run(new FakeWorld(), 'get_council', { councilId: 'my-council' }));
    expect(out.summary).toBe('Read My Council (6 members)');
    expect(out.observation).toContain(
      'Open: /councils/my-council · Edit: /councils/my-council/edit',
    );
    expect(out.observation).toContain('1. Architecture & Systems (architecture) — ');
    expect(out.observation).toContain('System topology [arch.topology]');
    expect(out.observation).toContain('Latency & Bottleneck Analyst (latency-bottleneck-analyst, ');
    expect(out.observation).toContain(
      'Watches: sec.data-privacy, econ.resource-budget, prod.acceptance',
    );
    expect(out.observation).toMatch(/Defers: .+ → /);
  });

  it('get_council on a preset offers no edit link; unknown ids list the real ones', async () => {
    const world = new FakeWorld();
    const preset = ok(await run(world, 'get_council', { councilId: 'strategy-council' }));
    expect(preset.observation).toContain('built-in, read-only');
    expect(preset.observation).not.toContain('/edit');
    const missing = failed(await run(world, 'get_council', { councilId: 'nope' }));
    expect(missing.message).toContain('There is no council "nope"');
    expect(missing.message).toContain('Strategy Council (strategy-council)');
    expect(missing.issues).toEqual([{ path: 'councilId', message: 'Unknown council "nope"' }]);
  });

  it('list_sessions and get_session give status, prompt excerpt and app links', async () => {
    const world = new FakeWorld();
    const list = ok(await run(world, 'list_sessions', {}));
    expect(list.summary).toBe('Listed 1 recent session');
    expect(list.observation).toContain(`/sessions/${SAMPLE_SESSION.id}/replay`);
    expect(list.observation).toContain('Open Debate · awaiting_user, live');

    const one = ok(await run(world, 'get_session', { sessionId: SAMPLE_SESSION.id }));
    expect(one.summary).toBe('Read session with Strategy Council (Open Debate)');
    expect(one.observation).toContain(`md: /api/sessions/${SAMPLE_SESSION.id}/export?format=md`);
    expect(one.observation).toContain(`Open: /sessions/${SAMPLE_SESSION.id}`);

    const empty = ok(await run(new FakeWorld({ sessions: [] }), 'list_sessions', { limit: 3 }));
    expect(empty.observation).toBe('No sessions yet.');
    expect(failed(await run(world, 'get_session', { sessionId: 'nope' })).message).toBe(
      'There is no session "nope".',
    );
  });

  it('list_models lists or filters the catalogue with prices, and survives an outage', async () => {
    const world = new FakeWorld();
    const all = ok(await run(world, 'list_models', {}));
    expect(all.summary).toBe('Listed 2 models');
    expect(all.observation).toContain(
      '- anthropic/claude-haiku-5.5 · Anthropic: Claude Haiku 5.5 · $1 / $5 · 200K context',
    );
    const some = ok(await run(world, 'list_models', { query: 'google flash' }));
    expect(some.summary).toBe('Listed 1 model matching "google flash"');
    expect(some.observation).not.toContain('haiku');
    expect(ok(await run(world, 'list_models', { query: 'zebra' })).observation).toBe(
      'No model matching "zebra".',
    );
    world.models = null;
    expect(failed(await run(world, 'list_models', {})).message).toContain(
      'The model list cannot be loaded right now',
    );
  });

  it('get_council reports the models a council names', async () => {
    const council = userCouncil();
    council.models = { member: 'anthropic/claude-haiku-5.5' };
    council.agents[0]!.model = 'google/gemini-3.8-flash';
    const world = new FakeWorld({ councils: [record(council)] });
    const out = ok(await run(world, 'get_council', { councilId: council.id }));
    expect(out.observation).toContain(
      'Models: members anthropic/claude-haiku-5.5 · sub-agents (inherited)',
    );
    expect(out.observation).toContain('· model google/gemini-3.8-flash');
  });

  it('explain answers from the knowledge module, or lists the topics', async () => {
    const world = new FakeWorld();
    const out = ok(await run(world, 'explain', { topic: 'how do raised hands work?' }));
    expect(out.observation).toContain('## The floor, spotlight, @mentions and raised hands');
    const none = ok(await run(world, 'explain', { topic: 'zebra quantum' }));
    expect(none.observation).toContain('Topics I can explain:');
  });
});

describe('argument validation', () => {
  it.each([
    ['get_council', { councilId: 'Bad Id' }, 'councilId'],
    ['get_council', {}, 'councilId'],
    ['list_sessions', { limit: 0 }, 'limit'],
    ['list_councils', { extra: true }, ''],
    ['explain', { topic: '' }, 'topic'],
    ['propose_session', { councilId: 'my-council', mode: 'chat', prompt: 'x' }, 'mode'],
    ['propose_session', { councilId: 'my-council', mode: 'debate', prompt: ' ' }, 'prompt'],
    ['propose_council_edit', { councilId: 'my-council', edits: [], summary: 'x' }, 'edits'],
    [
      'propose_council_edit',
      { councilId: 'my-council', edits: [{ op: 'explode' }], summary: 'x' },
      'edits.0.op',
    ],
  ] as const)('%s %j → issue at "%s"', async (tool, args, path) => {
    const world = new FakeWorld();
    const out = failed(await run(world, tool, args));
    expect(out.message).toBe(`The arguments for ${tool} are invalid. Fix these and call it again.`);
    expect(out.issues.map((i) => i.path)).toContain(path);
    expect(out.observation).toMatch(/^Error: /);
    expect(out.observation).toContain(`- ${path || '(arguments)'}: `);
    expect(world.proposals).toHaveLength(0);
  });
});

describe('propose_council', () => {
  it('builds and validates a new council, generating ids, and stores a create proposal', async () => {
    const world = new FakeWorld();
    const out = ok(
      await run(world, 'propose_council', {
        council: { name: 'Launch Review', members: [member('Legal'), member('Finance')] },
      }),
    );
    const proposal = AssistantProposalSchema.parse(out.proposal);
    expect(proposal).toMatchObject({
      kind: 'create_council',
      status: 'pending',
      councilId: null,
      before: null,
      baseUpdatedAt: null,
      summary: 'Create council “Launch Review” with 2 members',
    });
    expect(proposal.after?.id).toBe('launch-review');
    expect(proposal.after?.agents.map((a) => a.id)).toEqual(['legal', 'finance']);
    expect(proposal.diff?.kind).toBe('create');
    expect(proposal.diff?.membersAdded).toHaveLength(2);
    expect(out.summary).toBe('Proposed: Create council “Launch Review” with 2 members');
    expect(out.observation).toContain('Nothing has changed yet');
  });

  it('makes the generated id unique against existing councils', async () => {
    const world = new FakeWorld();
    const out = ok(
      await run(world, 'propose_council', {
        council: { name: 'My Council', members: [member('Legal'), member('Finance')] },
      }),
    );
    expect(out.proposal?.after?.id).toBe('my-council-2');
  });

  it('refuses an explicit id that is taken, fewer than two members, and invalid members', async () => {
    const world = new FakeWorld();
    const taken = failed(
      await run(world, 'propose_council', {
        council: { name: 'X', id: 'my-council', members: [member('A'), member('B')] },
      }),
    );
    expect(taken.issues[0]?.path).toBe('council.id');

    const lonely = failed(
      await run(world, 'propose_council', { council: { name: 'Solo', members: [member('A')] } }),
    );
    expect(lonely.message).toBe('A council needs at least 2 members.');

    const dupes = failed(
      await run(world, 'propose_council', {
        council: { name: 'Twins', members: [member('Same'), member('same')] },
      }),
    );
    expect(dupes.issues).toEqual([
      {
        path: 'council.members.1.name',
        message: '"same" is the same name as member 1; names must be unique.',
      },
    ]);

    const tooFewSubs = failed(
      await run(world, 'propose_council', {
        council: { name: 'Thin', members: [member('A', ['Only']), member('B')] },
      }),
    );
    expect(tooFewSubs.issues[0]?.path).toBe('council.members.0.subAgents');
    expect(world.proposals).toHaveLength(0);
  });

  it('basedOn copies the council under a new name and id, appending new members', async () => {
    const world = new FakeWorld();
    const out = ok(
      await run(world, 'propose_council', {
        council: { name: 'My Strategy', members: [member('Legal')] },
        basedOn: 'strategy-council',
      }),
    );
    const after = out.proposal?.after;
    expect(after?.id).toBe('my-strategy');
    expect(after?.name).toBe('My Strategy');
    expect(after?.agents).toHaveLength(7);
    expect(after?.agents.at(-1)?.name).toBe('Legal');
    expect(out.proposal?.summary).toBe(
      'Create council “My Strategy” as a copy of “Strategy Council” with 7 members',
    );
    expect(out.proposal?.notes).toContain(
      'Copied from “Strategy Council” (6 members), plus 1 new member',
    );
  });

  it('basedOn allows no new members, maps member issues to input paths, and checks the base', async () => {
    const world = new FakeWorld();
    const copy = ok(
      await run(world, 'propose_council', {
        council: { name: 'Plain Copy', description: 'Mine now.', members: [] },
        basedOn: 'design-council',
      }),
    );
    expect(copy.proposal?.after?.description).toBe('Mine now.');

    const clash = failed(
      await run(world, 'propose_council', {
        council: { name: 'Clash', members: [member('Security & Risk')] },
        basedOn: 'strategy-council',
      }),
    );
    expect(clash.issues[0]?.path).toBe('council.members.0.name');

    const unknown = failed(
      await run(world, 'propose_council', {
        council: { name: 'Ghost', members: [] },
        basedOn: 'nope',
      }),
    );
    expect(unknown.issues).toEqual([{ path: 'basedOn', message: 'Unknown council "nope"' }]);
  });

  it(`caps members at ${MAX_AGENTS}`, async () => {
    const members = Array.from({ length: MAX_AGENTS + 1 }, (_, i) => member(`M${i}`));
    const out = failed(
      await run(new FakeWorld(), 'propose_council', { council: { name: 'Huge', members } }),
    );
    expect(out.issues[0]).toEqual({
      path: 'council.members',
      message: `A council can have at most ${MAX_AGENTS} members`,
    });
  });
});

describe('propose_council_edit', () => {
  it('applies edits to a copy and stores before, after, diff, notes and base timestamp', async () => {
    const world = new FakeWorld();
    const out = ok(
      await run(world, 'propose_council_edit', {
        councilId: 'my-council',
        edits: [
          { op: 'add_member', member: member('Legal') },
          { op: 'remove_member', memberId: 'Economics & Unit Cost' },
        ],
        summary: 'Swap Economics for Legal',
      }),
    );
    const proposal = AssistantProposalSchema.parse(out.proposal);
    expect(proposal.kind).toBe('edit_council');
    expect(proposal.councilId).toBe('my-council');
    expect(proposal.baseUpdatedAt).toBe(world.councils.at(-1)?.updatedAt);
    expect(proposal.before?.agents).toHaveLength(6);
    expect(proposal.after?.agents.map((a) => a.name)).toContain('Legal');
    expect(proposal.diff?.membersAdded.map((m) => m.name)).toEqual(['Legal']);
    expect(proposal.diff?.membersRemoved.map((m) => m.name)).toEqual(['Economics & Unit Cost']);
    expect(proposal.notes.some((n) => n.includes('no longer'))).toBe(true);
    expect(proposal.summary).toBe('Swap Economics for Legal');
  });

  it('refuses presets with a hint to copy them', async () => {
    const world = new FakeWorld();
    const out = failed(
      await run(world, 'propose_council_edit', {
        councilId: 'strategy-council',
        edits: [{ op: 'rename_council', name: 'Mine' }],
        summary: 'Rename',
      }),
    );
    expect(out.message).toContain('built-in council and is read-only');
    expect(out.message).toContain('basedOn "strategy-council"');
    expect(out.issues[0]?.message).toContain('PRESET_READ_ONLY');
    expect(world.proposals).toHaveLength(0);
  });

  it('reports edits that fail, and edits that change nothing', async () => {
    const world = new FakeWorld();
    const bad = failed(
      await run(world, 'propose_council_edit', {
        councilId: 'my-council',
        edits: [{ op: 'remove_sub_agent', memberId: 'Nobody', subAgentId: 'x' }],
        summary: 'Remove',
      }),
    );
    expect(bad.issues[0]?.path).toBe('edits.0.memberId');
    expect(bad.observation).toContain('- edits.0.memberId: No member matches "Nobody"');

    const noop = failed(
      await run(world, 'propose_council_edit', {
        councilId: 'my-council',
        edits: [{ op: 'rename_council', name: 'My Council' }],
        summary: 'Rename to itself',
      }),
    );
    expect(noop.message).toBe('These edits would not change “My Council”.');
    expect(world.proposals).toHaveLength(0);
  });
});

describe('propose_council_delete and propose_session', () => {
  it('proposes deleting user councils only', async () => {
    const world = new FakeWorld();
    const out = ok(await run(world, 'propose_council_delete', { councilId: 'my-council' }));
    expect(AssistantProposalSchema.parse(out.proposal)).toMatchObject({
      kind: 'delete_council',
      councilId: 'my-council',
      after: null,
      summary: 'Delete council “My Council”',
    });
    expect(out.proposal?.diff?.kind).toBe('delete');
    const preset = failed(
      await run(world, 'propose_council_delete', { councilId: 'design-council' }),
    );
    expect(preset.message).toContain("can't delete it");
  });

  it('proposes a session on an existing council', async () => {
    const world = new FakeWorld();
    const out = ok(
      await run(world, 'propose_session', {
        councilId: 'strategy-council',
        mode: 'goal',
        prompt: 'Launch the beta by March',
      }),
    );
    expect(AssistantProposalSchema.parse(out.proposal)).toMatchObject({
      kind: 'start_session',
      councilId: 'strategy-council',
      session: { councilId: 'strategy-council', mode: 'goal', prompt: 'Launch the beta by March' },
      summary: 'Start Goal & Execution Plan with “Strategy Council”: Launch the beta by March',
    });
    const missing = failed(
      await run(world, 'propose_session', { councilId: 'ghost', mode: 'goal', prompt: 'x' }),
    );
    expect(missing.issues[0]?.path).toBe('councilId');
  });

  it('works on any council record, including ones created after the world', async () => {
    const world = new FakeWorld({ councils: [record(userCouncil('solo', 'Solo'))] });
    const out = ok(await run(world, 'list_councils', {}));
    expect(out.summary).toBe('Listed 1 council');
  });
});
