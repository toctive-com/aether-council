import { Global, Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { SessionCommandErrorFilter } from './common/api-exception.filter.js';
import { CLOCK, ENGINE_FACTORY, SERVER_CONFIG } from './common/tokens.js';
import type { ServerConfig } from './config.js';
import { createEngineFactory, type EngineFactory } from './engine/engine-factory.js';
import { CouncilsModule } from './modules/councils/councils.module.js';
import { ExportModule } from './modules/export/export.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { PersistenceModule } from './modules/persistence/persistence.module.js';
import { SessionsModule } from './modules/sessions/sessions.module.js';
import { systemClock, type Clock } from './orchestrator/clock.js';

export interface AppOverrides {
  clock?: Clock;
  engineFactory?: EngineFactory;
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
        {
          provide: ENGINE_FACTORY,
          useValue: overrides.engineFactory ?? createEngineFactory(config),
        },
      ],
      exports: [SERVER_CONFIG, CLOCK, ENGINE_FACTORY],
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
        HealthModule,
        CouncilsModule,
        SessionsModule,
        ExportModule,
      ],
      providers: [{ provide: APP_FILTER, useClass: SessionCommandErrorFilter }],
    };
  }
}
