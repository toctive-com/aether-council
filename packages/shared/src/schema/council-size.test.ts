import { describe, expect, it } from 'vitest';
import { findPresetCouncil } from '../presets/index.js';
import { MAX_AGENTS, parseCouncilConfig, type CouncilConfig } from './council.js';

/** A valid council of `n` minimal agents (unique ids, tags and sub-agents). */
function councilOf(n: number): CouncilConfig {
  const base = findPresetCouncil('strategy-council')!.agents[0]!;
  return {
    schemaVersion: 1,
    id: 'large-council',
    name: 'Large Council',
    description: 'Many members.',
    agents: Array.from({ length: n }, (_, i) => ({
      ...base,
      id: `member-${i}`,
      name: `Member ${i}`,
      color: `#${(0x335577 + i * 4099).toString(16).slice(-6).padStart(6, '0')}`,
      scope: {
        summary: 's',
        in: [{ tag: `m${i}.main`, label: 'Main', signals: ['main'] }],
        out: [],
      },
      watches: [],
      subAgents: [0, 1].map((k) => ({
        id: `member-${i}-sub-${k}`,
        name: `Sub ${k}`,
        task: 't',
        kind: 'check' as const,
        scopeTags: [`m${i}.main`],
      })),
    })),
  };
}

describe('council size', () => {
  it(`accepts councils of up to ${MAX_AGENTS} agents`, () => {
    expect(MAX_AGENTS).toBe(64);
    expect(parseCouncilConfig(councilOf(64)).ok).toBe(true);
  });

  it('rejects larger councils with a clear message', () => {
    const result = parseCouncilConfig(councilOf(65));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.issues).toContainEqual({
      path: 'agents',
      message: 'A council can have at most 64 agents',
    });
  });
});
