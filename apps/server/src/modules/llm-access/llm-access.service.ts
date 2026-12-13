import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { LlmAccessMode, UserSettings } from '@aether/shared';
import type { AssistantBrain } from '../../assistant/brain.js';
import { LlmAssistantBrain } from '../../assistant/llm-brain.js';
import { RuleAssistantBrain } from '../../assistant/rule-brain.js';
import { SecretBox } from '../../auth/secret-box.js';
import { ApiError } from '../../common/api-error.js';
import {
  DATABASE,
  ENGINE_FACTORY,
  PLATFORM_ASSISTANT_BRAIN,
  SERVER_CONFIG,
} from '../../common/tokens.js';
import type { ServerConfig } from '../../config.js';
import {
  resolveSessionBudget,
  type EngineContext,
  type EngineFactory,
} from '../../engine/engine-factory.js';
import { BudgetedLlmClient } from '../../engine/llm/budget.js';
import { CachingLlmClient } from '../../engine/llm/caching-client.js';
import { createOpenRouterClient } from '../../engine/llm/openai-compatible-client.js';
import type { LlmClient } from '../../engine/llm/types.js';
import { LlmCouncilEngine } from '../../engine/llm-engine.js';
import type { CouncilEngine } from '../../engine/types.js';
import { MockCouncilEngine } from '../../mock/mock-engine.js';
import { OPENROUTER_API } from '../../openrouter/tokens.js';
import type { OpenRouterApi } from '../../openrouter/openrouter-api.js';
import type { DatabaseHandle } from '../../persistence/db.js';
import { LlmCacheRepository } from '../../persistence/llm-cache-repository.js';
import { UserSettingsRepository } from '../../persistence/user-settings-repository.js';

/**
 * Models used when neither the council nor the user picks one and the server is not itself
 * configured for OpenRouter: popular, inexpensive models that support structured outputs.
 */
export const FALLBACK_OPENROUTER_MODELS = {
  member: 'google/gemini-3.8-flash',
  subAgent: 'anthropic/claude-haiku-5.5',
} as const;

const KEY_PURPOSE = 'openrouter-key';

/** A user's model access, resolved per request (settings can change at any time). */
type ResolvedAccess =
  { mode: 'own-key'; client: LlmClient } | { mode: 'platform' } | { mode: 'demo' };

/**
 * Decides where each user's sessions and assistant get their models, following the
 * account decisions in docs/AUTH_PLAN.md:
 *
 * 1. Guests: always the offline demo engine.
 * 2. A user with a saved OpenRouter key: OpenRouter on that key, with the user's default
 *    models (else the server's). The council's own model choices apply on top.
 * 3. Otherwise, when the operator set PLATFORM_KEY_FOR_USERS: the server's LLM_PROVIDER.
 * 4. Otherwise: the demo engine.
 *
 * It also owns saving keys: they are verified with OpenRouter, sealed with AUTH_SECRET and
 * bound to the user id, and never returned.
 */
@Injectable()
export class LlmAccessService {
  private readonly logger = new Logger(LlmAccessService.name);
  private readonly keyBox: SecretBox | null;
  private readonly cache: LlmCacheRepository;
  private readonly rules = new RuleAssistantBrain();

  constructor(
    @Inject(SERVER_CONFIG) private readonly config: ServerConfig,
    @Inject(ENGINE_FACTORY) private readonly platformEngines: EngineFactory,
    @Inject(PLATFORM_ASSISTANT_BRAIN) private readonly platformBrain: AssistantBrain,
    @Inject(OPENROUTER_API) private readonly openRouter: OpenRouterApi,
    @Inject(DATABASE) handle: DatabaseHandle,
    private readonly settings: UserSettingsRepository,
  ) {
    this.keyBox = config.auth.secret ? new SecretBox(config.auth.secret, KEY_PURPOSE) : null;
    this.cache = new LlmCacheRepository(handle.db);
  }

  /** What applies when neither the council nor the user picks a model. */
  get serverDefaults(): { member: string; subAgent: string } {
    const { provider, councilModel, subAgentModel } = this.config.llm;
    if (provider === 'openrouter' && councilModel && subAgentModel) {
      return { member: councilModel, subAgent: subAgentModel };
    }
    return { ...FALLBACK_OPENROUTER_MODELS };
  }

  /* --------------------------------------------------------------- engines */

  /** The engine for one session started by `userId` (null = guest). */
  async engineFor(userId: string | null, context: EngineContext): Promise<CouncilEngine> {
    const access = await this.resolve(userId);
    switch (access.mode) {
      case 'demo':
        return new MockCouncilEngine();
      case 'platform':
        return this.platformEngines(context);
      case 'own-key': {
        const client = this.cached(access.client);
        return new LlmCouncilEngine(
          new BudgetedLlmClient(
            client,
            resolveSessionBudget(this.config.llm.sessionTokenBudget, context),
          ),
          undefined,
          new BudgetedLlmClient(client, this.config.llm.headTokenBudget),
        );
      }
    }
  }

  /** The assistant brain answering `userId`. */
  async assistantBrainFor(userId: string | null): Promise<AssistantBrain> {
    const access = await this.resolve(userId);
    switch (access.mode) {
      case 'demo':
        return this.rules;
      case 'platform':
        return this.platformBrain;
      case 'own-key':
        return new LlmAssistantBrain(this.cached(access.client));
    }
  }

  /* -------------------------------------------------------------- settings */

  async settingsFor(userId: string): Promise<UserSettings> {
    const stored = await this.settings.get(userId);
    const hasKey = stored.openrouterKeySealed !== null && this.openKey(userId, stored) !== null;
    return {
      openrouterKey:
        hasKey && stored.openrouterKeyLast4 && stored.openrouterKeySavedAt
          ? { last4: stored.openrouterKeyLast4, savedAt: stored.openrouterKeySavedAt }
          : null,
      defaultModels: { member: stored.defaultMemberModel, subAgent: stored.defaultSubAgentModel },
      serverDefaults: this.serverDefaults,
      llmAccess: this.displayMode(hasKey),
      keyStorageAvailable: this.keyBox !== null,
    };
  }

  async setDefaultModels(
    userId: string,
    models: { member: string | null; subAgent: string | null },
  ): Promise<UserSettings> {
    await this.settings.setDefaultModels(userId, models);
    return this.settingsFor(userId);
  }

  /** Verifies the key with OpenRouter, then stores it sealed. */
  async saveOpenRouterKey(userId: string, key: string): Promise<UserSettings> {
    if (!this.keyBox) {
      throw new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'KEY_STORAGE_UNAVAILABLE',
        'This server cannot store API keys (its AUTH_SECRET is not set)',
      );
    }
    let check: Awaited<ReturnType<OpenRouterApi['verifyKey']>>;
    try {
      check = await this.openRouter.verifyKey(key);
    } catch (error) {
      this.logger.warn(
        `OpenRouter key check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ApiError(
        HttpStatus.BAD_GATEWAY,
        'OPENROUTER_UNREACHABLE',
        'OpenRouter could not be reached to check the key. Try again.',
      );
    }
    if (check === 'invalid') {
      throw ApiError.invalid('OpenRouter did not accept this key', [
        { path: 'key', message: 'OpenRouter did not accept this key' },
      ]);
    }
    await this.settings.setOpenRouterKey(userId, {
      sealed: this.keyBox.seal(key, userId),
      last4: key.slice(-4),
    });
    return this.settingsFor(userId);
  }

  async removeOpenRouterKey(userId: string): Promise<UserSettings> {
    await this.settings.setOpenRouterKey(userId, null);
    return this.settingsFor(userId);
  }

  /* -------------------------------------------------------------- internal */

  private async resolve(userId: string | null): Promise<ResolvedAccess> {
    if (userId === null) return { mode: 'demo' };
    const stored = await this.settings.get(userId);
    const key = this.openKey(userId, stored);
    if (key) {
      const defaults = this.serverDefaults;
      return {
        mode: 'own-key',
        client: createOpenRouterClient({
          apiKey: key,
          baseURL: this.config.llm.openrouter.baseUrl,
          appName: this.config.llm.openrouter.appName,
          models: {
            council: stored.defaultMemberModel ?? defaults.member,
            subAgent: stored.defaultSubAgentModel ?? defaults.subAgent,
          },
          temperature: this.config.llm.temperature,
        }),
      };
    }
    return this.config.userLlm.platformForUsers ? { mode: 'platform' } : { mode: 'demo' };
  }

  /** The user's key, or null when none is saved or it no longer opens (AUTH_SECRET changed). */
  private openKey(userId: string, stored: { openrouterKeySealed: string | null }): string | null {
    if (!stored.openrouterKeySealed || !this.keyBox) return null;
    const key = this.keyBox.open(stored.openrouterKeySealed, userId);
    if (key === null) {
      this.logger.warn(
        `The saved OpenRouter key of ${userId} cannot be decrypted (AUTH_SECRET changed?)`,
      );
    }
    return key;
  }

  /** How the settings page describes access; a mock platform is really the demo. */
  private displayMode(hasKey: boolean): LlmAccessMode {
    if (hasKey) return 'own-key';
    return this.config.userLlm.platformForUsers && this.config.llm.provider !== 'mock'
      ? 'platform'
      : 'demo';
  }

  /** The shared response cache in front of a user's client (LLM_REPLAY applies too). */
  private cached(client: LlmClient): LlmClient {
    return new CachingLlmClient(client, this.cache, {
      replay: this.config.llm.replay,
      temperature: this.config.llm.temperature,
      onStoreError: (error) =>
        this.logger.warn(
          `Could not store an LLM response: ${error instanceof Error ? error.message : 'unknown error'}`,
        ),
    });
  }
}
