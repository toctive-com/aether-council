import { Global, Logger, Module } from '@nestjs/common';
import { DATABASE, ENGINE_FACTORY, SERVER_CONFIG } from '../../common/tokens.js';
import type { ServerConfig } from '../../config.js';
import { createEngineFactory } from '../../engine/engine-factory.js';
import type { DatabaseHandle } from '../../persistence/db.js';
import { LlmCacheRepository } from '../../persistence/llm-cache-repository.js';

/** Provides the reasoning backend selected by LLM_PROVIDER, with its response cache. */
@Global()
@Module({
  providers: [
    {
      provide: ENGINE_FACTORY,
      inject: [SERVER_CONFIG, DATABASE],
      useFactory: (config: ServerConfig, handle: DatabaseHandle) => {
        const logger = new Logger('Engine');
        const factory = createEngineFactory(
          config.llm,
          new LlmCacheRepository(handle.db),
          (error) =>
            logger.warn(
              `Could not store an LLM response: ${error instanceof Error ? error.message : 'unknown error'}`,
            ),
        );
        logger.log(
          config.llm.provider === 'mock'
            ? 'Using the deterministic mock engine'
            : `Using ${config.llm.provider}: council=${config.llm.councilModel}, sub-agents=${config.llm.subAgentModel}${config.llm.replay ? ' (replay only)' : ''}`,
        );
        return factory;
      },
    },
  ],
  exports: [ENGINE_FACTORY],
})
export class EngineModule {}
