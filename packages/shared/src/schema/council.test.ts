import { describe, expect, it } from 'vitest';
import { strategyCouncil } from '../presets/strategy-council.js';
import { DEFAULT_COUNCIL_ID, PRESET_COUNCILS, findPresetCouncil } from '../presets/index.js';
import {
  CouncilConfigSchema,
  parseCouncilConfig,
  webSearchModeOf,
  type CouncilConfig,
} from './council.js';

/** Mutable deep copy of the default preset, for building invalid variants. */
function draft(): CouncilConfig {
  return structuredClone(CouncilConfigSchema.parse(strategyCouncil));
}

function issuesOf(input: unknown) {
  const result = parseCouncilConfig(input);
  if (result.ok) throw new Error('expected the council to be rejected');
  return result.issues;
}

describe('preset councils', () => {
  it('ships strategy, programming and design councils, strategy first and default', () => {
    expect(PRESET_COUNCILS.map((c) => c.id)).toEqual([
      'strategy-council',
      'programming-council',
      'design-council',
    ]);
    expect(DEFAULT_COUNCIL_ID).toBe('strategy-council');
    expect(findPresetCouncil('design-council')?.name).toBe('Design Council');
    expect(findPresetCouncil('nope')).toBeUndefined();
  });

  it.each(PRESET_COUNCILS.map((c) => [c.id, c] as const))(
    '%s is valid and well-formed',
    (_, council) => {
      expect(parseCouncilConfig(council).ok).toBe(true);
      expect(council.agents).toHaveLength(6);
      for (const agent of council.agents) {
        expect(agent.subAgents.length).toBeGreaterThanOrEqual(2);
        expect(agent.subAgents.length).toBeLessThanOrEqual(4);
        expect(agent.scope.out.length).toBeGreaterThan(0);
        expect(agent.watches.length).toBeGreaterThan(0);
      }
    },
  );

  it.each(PRESET_COUNCILS.map((c) => [c.id, c] as const))(
    '%s gives every agent a distinct colour and silhouette',
    (_, council) => {
      const colors = council.agents.map((a) => a.color.toLowerCase());
      const shapes = council.agents.map((a) => a.avatar.shape);
      expect(new Set(colors).size).toBe(colors.length);
      expect(new Set(shapes).size).toBe(shapes.length);
    },
  );

  it.each(PRESET_COUNCILS.map((c) => [c.id, c] as const))(
    '%s uses every in-scope tag in at least one sub-agent',
    (_, council) => {
      for (const agent of council.agents) {
        const covered = new Set(agent.subAgents.flatMap((s) => s.scopeTags));
        for (const item of agent.scope.in)
          expect(covered, `${agent.id}: ${item.tag}`).toContain(item.tag);
      }
    },
  );

  it('matches the default roster from the brief', () => {
    const council = findPresetCouncil(DEFAULT_COUNCIL_ID);
    expect(council?.agents.map((a) => a.id)).toEqual([
      'architecture',
      'product',
      'execution',
      'economics',
      'security',
      'contrarian',
    ]);
  });
});

describe('council invariants', () => {
  const cases: {
    name: string;
    mutate: (c: CouncilConfig) => void;
    path: string;
    message: RegExp;
  }[] = [
    {
      name: 'duplicate agent id',
      mutate: (c) => {
        c.agents[1]!.id = 'architecture';
      },
      path: 'agents.1.id',
      message: /Duplicate agent id "architecture"/,
    },
    {
      name: 'tag owned by two agents',
      mutate: (c) => {
        c.agents[1]!.scope.in[0]!.tag = 'arch.topology';
      },
      path: 'agents.1.scope.in.0.tag',
      message: /already owned by "architecture"/,
    },
    {
      name: 'tag listed twice by one agent',
      mutate: (c) => {
        c.agents[0]!.scope.in[1]!.tag = 'arch.topology';
      },
      path: 'agents.0.scope.in.1.tag',
      message: /listed twice/,
    },
    {
      name: 'sub-agent id reused across agents',
      mutate: (c) => {
        c.agents[1]!.subAgents[0]!.id = 'threat-modeler';
      },
      path: 'agents.4.subAgents.0.id',
      message: /already used by "product"/,
    },
    {
      name: 'sub-agent id equal to an agent id',
      mutate: (c) => {
        c.agents[0]!.subAgents[0]!.id = 'security';
      },
      path: 'agents.0.subAgents.0.id',
      message: /already used by an agent/,
    },
    {
      name: 'sub-agent tag outside the parent scope',
      mutate: (c) => {
        c.agents[0]!.subAgents[0]!.scopeTags = ['econ.costs'];
      },
      path: 'agents.0.subAgents.0.scopeTags.0',
      message: /not in Architecture & Systems's in-scope list/,
    },
    {
      name: 'deferral to itself',
      mutate: (c) => {
        c.agents[0]!.scope.out[0]!.deferTo = 'architecture';
      },
      path: 'agents.0.scope.out.0.deferTo',
      message: /cannot defer to itself/,
    },
    {
      name: 'deferral to an unknown agent',
      mutate: (c) => {
        c.agents[0]!.scope.out[0]!.deferTo = 'legal';
      },
      path: 'agents.0.scope.out.0.deferTo',
      message: /Unknown agent "legal"/,
    },
    {
      name: 'watching its own tag',
      mutate: (c) => {
        c.agents[0]!.watches = ['arch.latency'];
      },
      path: 'agents.0.watches.0',
      message: /cannot watch its own tag/,
    },
    {
      name: 'watching a tag nobody owns',
      mutate: (c) => {
        c.agents[0]!.watches = ['legal.contracts'];
      },
      path: 'agents.0.watches.0',
      message: /No agent owns the watched tag/,
    },
    {
      name: 'watching a tag twice',
      mutate: (c) => {
        c.agents[0]!.watches = ['econ.costs', 'econ.costs'];
      },
      path: 'agents.0.watches.1',
      message: /watched twice/,
    },
    {
      name: 'too few sub-agents',
      mutate: (c) => {
        c.agents[0]!.subAgents = c.agents[0]!.subAgents.slice(0, 1);
      },
      path: 'agents.0.subAgents',
      message: /at least 2 sub-agents/,
    },
    {
      name: 'too many sub-agents',
      mutate: (c) => {
        const base = c.agents[0]!.subAgents[0]!;
        c.agents[0]!.subAgents = [0, 1, 2, 3, 4].map((i) => ({ ...base, id: `extra-${i}` }));
      },
      path: 'agents.0.subAgents',
      message: /at most 4 sub-agents/,
    },
    {
      name: 'a single-agent council',
      mutate: (c) => {
        c.agents = c.agents.slice(0, 1);
        c.agents[0]!.scope.out = [];
        c.agents[0]!.watches = [];
      },
      path: 'agents',
      message: /at least 2 agents/,
    },
    {
      name: 'the reserved id "all"',
      mutate: (c) => {
        c.agents[5]!.id = 'all';
      },
      path: 'agents.5.id',
      message: /reserved/,
    },
    {
      name: 'malformed agent id',
      mutate: (c) => {
        c.agents[0]!.id = 'Architecture Agent';
      },
      path: 'agents.0.id',
      message: /lowercase slug/,
    },
    {
      name: 'malformed scope tag',
      mutate: (c) => {
        c.agents[0]!.scope.in[0]!.tag = 'topology';
      },
      path: 'agents.0.scope.in.0.tag',
      message: /domain\.item/,
    },
    {
      name: 'malformed colour',
      mutate: (c) => {
        c.agents[0]!.color = 'blue';
      },
      path: 'agents.0.color',
      message: /6-digit hex/,
    },
  ];

  it.each(cases)('rejects $name', ({ mutate, path, message }) => {
    const council = draft();
    mutate(council);
    const issues = issuesOf(council);
    expect(issues).toContainEqual({ path, message: expect.stringMatching(message) as string });
  });

  it('rejects unknown keys so typos in hand-written JSON are caught', () => {
    const council = { ...draft(), colour: '#ffffff' };
    expect(issuesOf(council).some((i) => i.message.toLowerCase().includes('unrecognized'))).toBe(
      true,
    );
  });

  it('rejects a wrong schema version', () => {
    expect(issuesOf({ ...draft(), schemaVersion: 2 })[0]?.path).toBe('schemaVersion');
  });

  it('normalises signal keywords to trimmed lowercase', () => {
    const council = draft();
    council.agents[0]!.scope.in[0]!.signals = ['  Micro-Service  '];
    const result = parseCouncilConfig(council);
    expect(result.ok && result.council.agents[0]!.scope.in[0]!.signals).toEqual(['micro-service']);
  });
});

describe('web search setting', () => {
  it('is off unless the council turns it on', () => {
    expect(webSearchModeOf(CouncilConfigSchema.parse(strategyCouncil))).toBe('off');
    for (const search of ['off', 'sub_agents', 'everyone'] as const) {
      const council = CouncilConfigSchema.parse({ ...strategyCouncil, web: { search } });
      expect(webSearchModeOf(council)).toBe(search);
    }
    expect(webSearchModeOf(CouncilConfigSchema.parse({ ...strategyCouncil, web: {} }))).toBe('off');
  });

  it('rejects unknown modes and fields', () => {
    const bad = parseCouncilConfig({ ...strategyCouncil, web: { search: 'members' } });
    expect(bad.ok).toBe(false);
    expect(parseCouncilConfig({ ...strategyCouncil, web: { fetch: true } }).ok).toBe(false);
  });
});
