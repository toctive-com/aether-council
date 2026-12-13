import { Module, type DynamicModule } from '@nestjs/common';
import type { AssistantBrain } from '../../assistant/brain.js';
import { ASSISTANT_BRAINS, DATABASE } from '../../common/tokens.js';
import { AssistantRepository } from '../../persistence/assistant-repository.js';
import type { DatabaseHandle } from '../../persistence/db.js';
import { LlmAccessService } from '../llm-access/llm-access.service.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService, type AssistantBrainSource } from './assistant.service.js';

/** The platform assistant: `/api/assistant`. */
@Module({})
export class AssistantModule {
  /** `brain` answers every user instead of their own model access (tests). */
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
        {
          provide: ASSISTANT_BRAINS,
          inject: [LlmAccessService],
          useFactory: (access: LlmAccessService): AssistantBrainSource => ({
            forUser: (userId) =>
              brain ? Promise.resolve(brain) : access.assistantBrainFor(userId),
          }),
        },
      ],
    };
  }
}
