import { Logger, Module, type DynamicModule } from '@nestjs/common';
import { ASSISTANT_BRAIN, DATABASE, SERVER_CONFIG } from '../../common/tokens.js';
import type { ServerConfig } from '../../config.js';
import type { AssistantBrain } from '../../assistant/brain.js';
import { selectAssistantBrain } from '../../assistant/select-brain.js';
import { AssistantRepository } from '../../persistence/assistant-repository.js';
import type { DatabaseHandle } from '../../persistence/db.js';
import { LlmCacheRepository } from '../../persistence/llm-cache-repository.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';

/** The platform assistant: `/api/assistant`. */
@Module({})
export class AssistantModule {
  /** `brain` replaces the configured one (tests). */
  static register(brain?: AssistantBrain): DynamicModule {
    return {
      module: AssistantModule,
      imports: [SessionsModule],
      controllers: [AssistantController],
      providers: [
        AssistantService,
        {
          provide: AssistantRepository,
          inject: [DATABASE],
          useFactory: (handle: DatabaseHandle) => new AssistantRepository(handle.db),
        },
        brain
          ? { provide: ASSISTANT_BRAIN, useValue: brain }
          : {
              provide: ASSISTANT_BRAIN,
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
                    ? 'Assistant uses the deterministic command interpreter (mock mode)'
                    : `Assistant uses ${selected.provider}: ${selected.model}`,
                );
                return selected;
              },
            },
      ],
    };
  }
}
