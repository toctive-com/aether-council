import { describe, expect, it } from 'vitest';
import { loadServerConfig } from '../config.js';
import type { LlmResponseStore } from '../engine/llm/caching-client.js';
import { LlmAssistantBrain } from './llm-brain.js';
import { RuleAssistantBrain } from './rule-brain.js';
import { selectAssistantBrain } from './select-brain.js';

const store: LlmResponseStore = { get: () => Promise.resolve(null), put: () => Promise.resolve() };

describe('selectAssistantBrain', () => {
  it('uses the rule brain in mock mode', () => {
    const brain = selectAssistantBrain(loadServerConfig({}).llm, store);
    expect(brain).toBeInstanceOf(RuleAssistantBrain);
    expect([brain.kind, brain.provider, brain.model]).toEqual(['rules', 'mock', null]);
  });

  it('uses the LLM brain on the council model with a live provider', () => {
    const config = loadServerConfig({
      LLM_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: 'test-key',
      COUNCIL_MODEL: 'vendor/big',
      SUBAGENT_MODEL: 'vendor/small',
    });
    const brain = selectAssistantBrain(config.llm, store);
    expect(brain).toBeInstanceOf(LlmAssistantBrain);
    expect([brain.kind, brain.provider, brain.model]).toEqual(['llm', 'openrouter', 'vendor/big']);
  });
});
