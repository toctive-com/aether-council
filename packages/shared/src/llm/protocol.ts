import { z } from 'zod';
import { ModelIdSchema } from '../schema/council.js';

/**
 * Contracts for the model catalogue and a user's LLM settings (their own OpenRouter key and
 * default models). The key itself is write-only: no response ever carries it.
 */

/** One model a council can use; prices are US dollars per million tokens. */
export interface ModelInfo {
  id: string;
  name: string;
  /** The vendor part of the id (`anthropic` in `anthropic/claude-haiku-5.5`). */
  vendor: string;
  contextLength: number | null;
  /** Null when OpenRouter does not publish a price. 0 = free. */
  promptPricePerMillion: number | null;
  completionPricePerMillion: number | null;
}

/** `GET /api/models`: models that support structured outputs, which the councils need. */
export interface ModelCatalog {
  models: ModelInfo[];
  /** When OpenRouter was last asked (ISO 8601). */
  fetchedAt: string;
}

/**
 * Where a signed-in user's sessions and assistant get their model access:
 * - `own-key`: their saved OpenRouter key (they pay).
 * - `platform`: the server's own provider settings (an operator opted in).
 * - `demo`: the offline demo engine; no model is called.
 */
export type LlmAccessMode = 'own-key' | 'platform' | 'demo';

export interface DefaultModels {
  member: string | null;
  subAgent: string | null;
}

/** `GET /api/me/settings`. */
export interface UserSettings {
  openrouterKey: { last4: string; savedAt: string } | null;
  /** The user's defaults; null fields fall back to `serverDefaults`. */
  defaultModels: DefaultModels;
  /** What applies when neither the council nor the user picks a model. */
  serverDefaults: { member: string; subAgent: string };
  llmAccess: LlmAccessMode;
  /** False when the server has no AUTH_SECRET, so keys cannot be stored. */
  keyStorageAvailable: boolean;
}

export const UpdateSettingsBodySchema = z.strictObject({
  defaultModels: z.strictObject({
    member: ModelIdSchema.nullable(),
    subAgent: ModelIdSchema.nullable(),
  }),
});
export type UpdateSettingsBody = z.infer<typeof UpdateSettingsBodySchema>;

/** OpenRouter keys look like `sk-or-v1-<64 hex>`; only the prefix and length are checked here. */
export const SaveOpenRouterKeyBodySchema = z.strictObject({
  key: z
    .string()
    .trim()
    .min(20, 'That does not look like an OpenRouter key')
    .max(200, 'That does not look like an OpenRouter key')
    .regex(/^sk-or-[A-Za-z0-9_-]+$/, 'OpenRouter keys start with "sk-or-"'),
});
export type SaveOpenRouterKeyBody = z.infer<typeof SaveOpenRouterKeyBodySchema>;
