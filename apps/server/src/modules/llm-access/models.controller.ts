import { Controller, Get, HttpStatus, Inject, Logger } from '@nestjs/common';
import type { ModelCatalog } from '@aether/shared';
import { ApiError } from '../../common/api-error.js';
import { ModelCatalogService } from '../../openrouter/model-catalog.js';

/** `GET /api/models`: OpenRouter models that can run a council. Public (no key needed). */
@Controller('models')
export class ModelsController {
  private readonly logger = new Logger(ModelsController.name);

  constructor(@Inject(ModelCatalogService) private readonly catalog: ModelCatalogService) {}

  @Get()
  async list(): Promise<ModelCatalog> {
    try {
      return await this.catalog.catalog();
    } catch (error) {
      this.logger.warn(
        `Model list unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'MODELS_UNAVAILABLE',
        'The model list could not be loaded from OpenRouter. Try again in a moment.',
      );
    }
  }
}
