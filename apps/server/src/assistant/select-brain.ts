import type { LlmConfig } from '../config.js';
import { createLlmClient } from '../engine/engine-factory.js';
import { CachingLlmClient, type LlmResponseStore } from '../engine/llm/caching-client.js';
import type { AssistantBrain } from './brain.js';
import { LlmAssistantBrain } from './llm-brain.js';
import { RuleAssistantBrain } from './rule-brain.js';

/**
 * The assistant follows the engine's provider: in mock mode (no model configured) the
 * deterministic {@link RuleAssistantBrain} answers; with a live provider the
 * {@link LlmAssistantBrain} drives the same tools on the council-tier model, behind the
 * shared response cache (so `LLM_REPLAY` applies to the assistant too).
 */
export function selectAssistantBrain(
  llm: LlmConfig,
  store: LlmResponseStore,
  onStoreError: (error: unknown) => void = () => {},
): AssistantBrain {
  const client = createLlmClient(llm);
  if (!client) return new RuleAssistantBrain();
  return new LlmAssistantBrain(
    new CachingLlmClient(client, store, {
      replay: llm.replay,
      temperature: llm.temperature,
      onStoreError,
    }),
  );
}
