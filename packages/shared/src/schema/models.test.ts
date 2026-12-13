import { describe, expect, it } from 'vitest';
import { findPresetCouncil } from '../presets/index.js';
import { ModelIdSchema, parseCouncilConfig, type CouncilConfig } from './council.js';
import {
  headModelOf,
  headNameOf,
  memberModelOf,
  modelsNamedBy,
  subAgentModelOf,
} from './models.js';

function strategy(): CouncilConfig {
  return structuredClone(findPresetCouncil('strategy-council')!);
}

describe('ModelIdSchema', () => {
  it('accepts provider model ids', () => {
    for (const id of [
      'anthropic/claude-haiku-5.5',
      'google/gemini-3.8-flash',
      'meta-llama/llama-4-maverick:free',
      '~anthropic/claude-sonnet-latest',
      'llama4',
    ]) {
      expect(ModelIdSchema.safeParse(id).success, id).toBe(true);
    }
  });

  it('rejects empty, spaced or odd ids', () => {
    for (const id of [
      '',
      ' ',
      'has space/model',
      '/leading-slash',
      'a'.repeat(129),
      'x/<script>',
    ]) {
      expect(ModelIdSchema.safeParse(id).success, id).toBe(false);
    }
  });
});

describe('council model choices', () => {
  it('are optional: presets without models stay valid', () => {
    const council = strategy();
    expect(parseCouncilConfig(council).ok).toBe(true);
    expect(modelsNamedBy(council)).toEqual([]);
  });

  it('resolve the most specific choice first', () => {
    const council = strategy();
    council.models = { member: 'vendor/member-default', subAgent: 'vendor/sub-default' };
    const [first, second] = council.agents;
    first!.model = 'vendor/first-member';
    first!.subAgents[0]!.model = 'vendor/first-sub';
    expect(parseCouncilConfig(council).ok).toBe(true);

    expect(memberModelOf(council, first!)).toBe('vendor/first-member');
    expect(memberModelOf(council, second!)).toBe('vendor/member-default');
    expect(subAgentModelOf(council, first!.subAgents[0]!)).toBe('vendor/first-sub');
    expect(subAgentModelOf(council, first!.subAgents[1]!)).toBe('vendor/sub-default');
    expect(modelsNamedBy(council)).toEqual([
      'vendor/first-member',
      'vendor/first-sub',
      'vendor/member-default',
      'vendor/sub-default',
    ]);
  });

  it('leave the choice to the account when the council names nothing', () => {
    const council = strategy();
    expect(memberModelOf(council, council.agents[0]!)).toBeUndefined();
    expect(subAgentModelOf(council, council.agents[0]!.subAgents[0]!)).toBeUndefined();
  });

  it("give the Head of Council its own model, else the members' model", () => {
    const council = strategy();
    expect(headModelOf(council)).toBeUndefined();
    council.models = { member: 'vendor/member-default' };
    expect(headModelOf(council)).toBe('vendor/member-default');
    council.head = { model: 'vendor/head' };
    expect(parseCouncilConfig(council).ok).toBe(true);
    expect(headModelOf(council)).toBe('vendor/head');
    expect(modelsNamedBy(council)).toEqual(['vendor/head', 'vendor/member-default']);
  });

  it('report a bad model id at its exact path', () => {
    const council = strategy();
    council.agents[1]!.subAgents[0]!.model = 'bad model';
    const result = parseCouncilConfig(council);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.path).toBe('agents.1.subAgents.0.model');
  });
});

describe('the Head of Council', () => {
  it('is called "Head of Council" unless the council names it', () => {
    const council = strategy();
    expect(headNameOf(council)).toBe('Head of Council');
    council.head = { name: 'Chief of Staff', instructions: 'Push for a decision by the end.' };
    expect(parseCouncilConfig(council).ok).toBe(true);
    expect(headNameOf(council)).toBe('Chief of Staff');
  });

  it('rejects an empty name, long instructions and unknown fields', () => {
    const council = strategy();
    for (const [head, path] of [
      [{ name: '  ' }, 'head.name'],
      [{ instructions: 'x'.repeat(2001) }, 'head.instructions'],
      [{ seat: 'centre' }, 'head'],
    ] as const) {
      const result = parseCouncilConfig({ ...council, head });
      expect(result.ok, path).toBe(false);
      if (!result.ok) expect(result.issues[0]?.path).toBe(path);
    }
  });
});
