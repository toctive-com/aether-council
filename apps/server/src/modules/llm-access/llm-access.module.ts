import { Global, Logger, Module, type DynamicModule } from '@nestjs/common';
import type { AssistantBrain } from '../../assistant/brain.js';
import { selectAssistantBrain } from '../../assistant/select-brain.js';
import { DATABASE, PLATFORM_ASSISTANT_BRAIN, SERVER_CONFIG } from '../../common/tokens.js';
import type { ServerConfig } from '../../config.js';
import { ModelCatalogService } from '../../openrouter/model-catalog.js';
import {
  FixtureOpenRouterApi,
  HttpOpenRouterApi,
  type OpenRouterApi,
} from '../../openrouter/openrouter-api.js';
import { OPENROUTER_API } from '../../openrouter/tokens.js';
import type { DatabaseHandle } from '../../persistence/db.js';
import { LlmCacheRepository } from '../../persistence/llm-cache-repository.js';
import { LlmAccessService } from './llm-access.service.js';
import { MeController } from './me.controller.js';
import { ModelsController } from './models.controller.js';

export interface LlmAccessOverrides {
  /** Replaces OpenRouter's account API (tests). */
  openRouterApi?: OpenRouterApi;
}

/**
 * Per-user model access: saved OpenRouter keys, default models, the model catalogue, and
 * the engine / assistant brain each user gets. Global so sessions and the assistant can
 * use `LlmAccessService` without importing it.
 */
@Global()
@Module({})
export class LlmAccessModule {
  static register(overrides: LlmAccessOverrides = {}): DynamicModule {
    return {
      module: LlmAccessModule,
      controllers: [MeController, ModelsController],
      providers: [
        LlmAccessService,
        {
          provide: OPENROUTER_API,
          inject: [SERVER_CONFIG],
          useFactory: (config: ServerConfig): OpenRouterApi =>
            overrides.openRouterApi ??
            (config.userLlm.modelsFixture
              ? new FixtureOpenRouterApi(config.userLlm.modelsFixture)
              : new HttpOpenRouterApi(config.llm.openrouter.baseUrl)),
        },
        {
          provide: ModelCatalogService,
          inject: [OPENROUTER_API],
          useFactory: (api: OpenRouterApi) => new ModelCatalogService(api),
        },
        {
          provide: PLATFORM_ASSISTANT_BRAIN,
          inject: [SERVER_CONFIG, DATABASE],
          useFactory: (config: ServerConfig, handle: DatabaseHandle): AssistantBrain => {
            const logger = new Logger('Assistant');
            const selected = selectAssistantBrain(
              config.llm,
              new LlmCacheRepository(handle.db),
              (error) =>
                logger.warn(
                  `Could not store an LLM response: ${error instanceof Error ? error.message : 'unknown error'}`,
                ),
            );
            logger.log(
              selected.kind === 'rules'
                ? 'Platform assistant: the deterministic command interpreter (mock mode)'
                : `Platform assistant: ${selected.provider} ${selected.model}`,
            );
            return selected;
          },
        },
      ],
      exports: [LlmAccessService, ModelCatalogService],
    };
  }
}
