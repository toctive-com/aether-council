import type { LlmConfig } from '../config.js';
import { MockCouncilEngine } from '../mock/mock-engine.js';
import { AnthropicClient } from './llm/anthropic-client.js';
import { BudgetedLlmClient } from './llm/budget.js';
import { CachingLlmClient, type LlmResponseStore } from './llm/caching-client.js';
import { GeminiClient } from './llm/gemini-client.js';
import { OpenAiCompatibleClient, createOpenRouterClient } from './llm/openai-compatible-client.js';
import type { LlmClient } from './llm/types.js';
import { LlmCouncilEngine } from './llm-engine.js';
import type { CouncilEngine } from './types.js';

/** What a session tells the factory so per-session limits can fit the council. */
export interface EngineContext {
  readonly agentCount: number;
  readonly subAgentCount: number;
}

/** Creates one engine per session (each live session gets its own token budget). */
export type EngineFactory = (context: EngineContext) => CouncilEngine;

/** Rough per-member and per-sub-agent spend for one round plus a few follow-ups. */
export const AUTO_BUDGET = { perAgent: 20_000, perSubAgent: 4_000 } as const;

/**
 * Token budget for one session. `auto` scales with council size, so a 64-member council is
 * not cut off mid-round by a cap sized for six members (6 members x 3 sub-agents ≈ 192k).
 */
export function resolveSessionBudget(setting: number | 'auto', context: EngineContext): number {
  if (setting !== 'auto') return setting;
  return (
    context.agentCount * AUTO_BUDGET.perAgent + context.subAgentCount * AUTO_BUDGET.perSubAgent
  );
}

/** Builds the provider client once; config validation already guaranteed the required fields. */
export function createLlmClient(llm: LlmConfig): LlmClient | null {
  const models = (): { council: string; subAgent: string } => {
    if (!llm.councilModel || !llm.subAgentModel)
      throw new Error(`LLM_PROVIDER=${llm.provider} needs COUNCIL_MODEL and SUBAGENT_MODEL`);
    return { council: llm.councilModel, subAgent: llm.subAgentModel };
  };
  switch (llm.provider) {
    case 'mock':
      return null;
    case 'openrouter':
      return createOpenRouterClient({
        apiKey: llm.openrouter.apiKey ?? '',
        baseURL: llm.openrouter.baseUrl,
        appName: llm.openrouter.appName,
        models: models(),
        temperature: llm.temperature,
      });
    case 'openai':
      return new OpenAiCompatibleClient({
        provider: 'openai',
        // Local OpenAI-compatible servers ignore the key, but the SDK requires a value.
        apiKey: llm.openai.apiKey ?? 'not-needed',
        ...(llm.openai.baseUrl ? { baseURL: llm.openai.baseUrl } : {}),
        models: models(),
        temperature: llm.temperature,
      });
    case 'anthropic':
      return new AnthropicClient({ apiKey: llm.anthropic.apiKey, models: models() });
    case 'gemini':
      return new GeminiClient({
        apiKey: llm.gemini.apiKey ?? '',
        models: models(),
        temperature: llm.temperature,
      });
  }
}

export function createEngineFactory(
  llm: LlmConfig,
  store: LlmResponseStore,
  onStoreError: (error: unknown) => void = () => {},
): EngineFactory {
  const client = createLlmClient(llm);
  if (!client) return () => new MockCouncilEngine();
  const cached = new CachingLlmClient(client, store, {
    replay: llm.replay,
    temperature: llm.temperature,
    onStoreError,
  });
  return (context) =>
    new LlmCouncilEngine(
      new BudgetedLlmClient(cached, resolveSessionBudget(llm.sessionTokenBudget, context)),
      undefined,
      new BudgetedLlmClient(cached, llm.headTokenBudget),
    );
}
