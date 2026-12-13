import { Global, Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { SessionCommandErrorFilter } from './common/api-exception.filter.js';
import { CLOCK, ENGINE_FACTORY, SERVER_CONFIG } from './common/tokens.js';
import type { AssistantBrain } from './assistant/brain.js';
import type { ServerConfig } from './config.js';
import type { EngineFactory } from './engine/engine-factory.js';
import type { OpenRouterApi } from './openrouter/openrouter-api.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { LlmAccessModule } from './modules/llm-access/llm-access.module.js';
import { AssistantModule } from './modules/assistant/assistant.module.js';
import { CouncilsModule } from './modules/councils/councils.module.js';
import { EngineModule } from './modules/engine/engine.module.js';
import { ExportModule } from './modules/export/export.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { PersistenceModule } from './modules/persistence/persistence.module.js';
import { SessionsModule } from './modules/sessions/sessions.module.js';
import { systemClock, type Clock } from './orchestrator/clock.js';

export interface AppOverrides {
  clock?: Clock;
  /** Replaces the configured reasoning backend (tests). */
  engineFactory?: EngineFactory;
  /** Answers every user instead of their own model access (tests). */
  assistantBrain?: AssistantBrain;
  /** Replaces OpenRouter's account API: key checks and the model list (tests). */
  openRouterApi?: OpenRouterApi;
}

/** Process-wide configuration and infrastructure, available to every module. */
@Global()
@Module({})
class CoreModule {
  static register(config: ServerConfig, overrides: AppOverrides): DynamicModule {
    return {
      module: CoreModule,
      providers: [
        { provide: SERVER_CONFIG, useValue: config },
        { provide: CLOCK, useValue: overrides.clock ?? systemClock },
      ],
      exports: [SERVER_CONFIG, CLOCK],
    };
  }
}

/** Test seam: a fixed engine factory instead of the configured provider. */
@Global()
@Module({})
class EngineOverrideModule {
  static register(factory: EngineFactory): DynamicModule {
    return {
      module: EngineOverrideModule,
      providers: [{ provide: ENGINE_FACTORY, useValue: factory }],
      exports: [ENGINE_FACTORY],
    };
  }
}

@Module({})
export class AppModule {
  static register(config: ServerConfig, overrides: AppOverrides = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        CoreModule.register(config, overrides),
        PersistenceModule,
        overrides.engineFactory
          ? EngineOverrideModule.register(overrides.engineFactory)
          : EngineModule,
        AuthModule,
        LlmAccessModule.register(
          overrides.openRouterApi ? { openRouterApi: overrides.openRouterApi } : {},
        ),
        HealthModule,
        CouncilsModule,
        SessionsModule,
        ExportModule,
        AssistantModule.register(overrides.assistantBrain),
      ],
      providers: [{ provide: APP_FILTER, useClass: SessionCommandErrorFilter }],
    };
  }
}
