import { describe, expect, it } from 'vitest';
import { loadServerConfig } from '../config.js';
import { MockCouncilEngine } from '../mock/mock-engine.js';
import { AUTO_BUDGET, createEngineFactory, resolveSessionBudget } from './engine-factory.js';
import { LlmCouncilEngine } from './llm-engine.js';

const store = { get: () => Promise.resolve(null), put: () => Promise.resolve() };

describe('resolveSessionBudget', () => {
  it('scales the automatic budget with council size', () => {
    expect(resolveSessionBudget('auto', { agentCount: 6, subAgentCount: 18 })).toBe(
      6 * AUTO_BUDGET.perAgent + 18 * AUTO_BUDGET.perSubAgent,
    );
    expect(resolveSessionBudget('auto', { agentCount: 64, subAgentCount: 192 })).toBe(2_048_000);
  });

  it('keeps an explicit budget as it is', () => {
    expect(resolveSessionBudget(50_000, { agentCount: 64, subAgentCount: 192 })).toBe(50_000);
  });
});

describe('createEngineFactory', () => {
  it('returns the mock engine by default and an LLM engine for live providers', () => {
    const ctx = { agentCount: 6, subAgentCount: 18 };
    expect(createEngineFactory(loadServerConfig({}).llm, store)(ctx)).toBeInstanceOf(
      MockCouncilEngine,
    );
    const live = loadServerConfig({
      LLM_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: 'k',
      COUNCIL_MODEL: 'a/b',
      SUBAGENT_MODEL: 'a/c',
    });
    const engine = createEngineFactory(live.llm, store)(ctx);
    expect(engine).toBeInstanceOf(LlmCouncilEngine);
    expect(engine.models).toEqual({ councilModel: 'a/b', subAgentModel: 'a/c' });
  });
});
