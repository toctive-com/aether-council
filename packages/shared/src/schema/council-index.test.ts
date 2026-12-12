import { describe, expect, it } from 'vitest';
import { findPresetCouncil } from '../presets/index.js';
import { indexCouncil } from './council-index.js';

const council = findPresetCouncil('strategy-council')!;
const index = indexCouncil(council);

describe('indexCouncil', () => {
  it('lists agents in config order', () => {
    expect(index.agentIds).toEqual(council.agents.map((a) => a.id));
    expect(index.agent('security')?.name).toBe('Security & Risk');
    expect(index.agent('unknown')).toBeUndefined();
  });

  it('resolves tag ownership and scope items', () => {
    expect(index.tagOwner('sec.controls')).toBe('security');
    expect(index.scopeItem('arch.latency')?.label).toBe('Latency');
    expect(index.tagOwner('legal.contracts')).toBeUndefined();
  });

  it('resolves sub-agents to their parent', () => {
    expect(index.subAgentOwner('threat-modeler')).toBe('security');
    expect(index.subAgent('edge-case-hunter')?.kind).toBe('check');
    expect(index.subAgentOwner('nobody')).toBeUndefined();
  });

  it('lists watchers of a tag', () => {
    expect(index.watchersOf('sec.controls')).toEqual(['execution']);
    expect(index.watchersOf('prod.priority')).toEqual(['execution', 'economics']);
    expect(index.watchersOf('arch.latency')).toEqual([]);
  });
});
