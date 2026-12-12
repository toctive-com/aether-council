import type { ServerConfig } from '../config.js';
import { MockCouncilEngine } from '../mock/mock-engine.js';
import type { CouncilEngine } from './types.js';

export type EngineFactory = () => CouncilEngine;

/**
 * Resolves the configured reasoning backend. Fails at boot for providers that are not
 * implemented yet, rather than at the first session.
 */
export function createEngineFactory(config: Pick<ServerConfig, 'llmProvider'>): EngineFactory {
  switch (config.llmProvider) {
    case 'mock':
      return () => new MockCouncilEngine();
    default:
      throw new Error(
        `LLM_PROVIDER=${config.llmProvider} is not available yet; live providers arrive in Phase 6. Use LLM_PROVIDER=mock.`,
      );
  }
}
