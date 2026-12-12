import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { CouncilIdSchema, parseCouncilConfig, type CouncilConfig } from '@aether/shared';
import { ApiError } from '../../common/api-error.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { CouncilsRepository, type CouncilRecord } from '../../persistence/councils-repository.js';

export interface CouncilSummary {
  id: string;
  name: string;
  description: string;
  isPreset: boolean;
  agentCount: number;
  updatedAt: string;
}

const idPipe = new ZodValidationPipe(CouncilIdSchema);

/** Validates untrusted council JSON, turning schema issues into a 422 with field paths. */
function requireValidCouncil(body: unknown): CouncilConfig {
  const result = parseCouncilConfig(body);
  if (!result.ok) throw ApiError.invalid('The council configuration is invalid', result.issues);
  return result.council;
}

@Controller('councils')
export class CouncilsController {
  constructor(private readonly councils: CouncilsRepository) {}

  @Get()
  async list(): Promise<CouncilSummary[]> {
    const records = await this.councils.list();
    return records.map(({ id, name, description, isPreset, config, updatedAt }) => ({
      id,
      name,
      description,
      isPreset,
      agentCount: config.agents.length,
      updatedAt,
    }));
  }

  /** Dry-run validation for the council editor; always 200. */
  @Post('validate')
  @HttpCode(HttpStatus.OK)
  validate(@Body() body: unknown): { ok: boolean; issues: { path: string; message: string }[] } {
    const result = parseCouncilConfig(body);
    return result.ok ? { ok: true, issues: [] } : { ok: false, issues: result.issues };
  }

  @Get(':id')
  async get(@Param('id', idPipe) id: string): Promise<CouncilRecord> {
    const record = await this.councils.get(id);
    if (!record) throw ApiError.notFound('COUNCIL_NOT_FOUND', `No council "${id}"`);
    return record;
  }

  @Post()
  async create(@Body() body: unknown): Promise<CouncilRecord> {
    const config = requireValidCouncil(body);
    const record = await this.councils.create(config);
    if (!record)
      throw ApiError.conflict('COUNCIL_EXISTS', `A council with id "${config.id}" already exists`);
    return record;
  }

  @Put(':id')
  async update(@Param('id', idPipe) id: string, @Body() body: unknown): Promise<CouncilRecord> {
    const config = requireValidCouncil(body);
    if (config.id !== id) {
      throw ApiError.invalid('The council id cannot change', [
        { path: 'id', message: `Expected "${id}"` },
      ]);
    }
    await this.requireEditable(id);
    const record = await this.councils.update(config);
    if (!record) throw ApiError.notFound('COUNCIL_NOT_FOUND', `No council "${id}"`);
    return record;
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', idPipe) id: string): Promise<void> {
    await this.requireEditable(id);
    await this.councils.delete(id);
  }

  private async requireEditable(id: string): Promise<void> {
    const existing = await this.councils.get(id);
    if (!existing) throw ApiError.notFound('COUNCIL_NOT_FOUND', `No council "${id}"`);
    if (existing.isPreset) {
      throw ApiError.forbidden(
        'PRESET_READ_ONLY',
        `"${existing.name}" is built in; save a copy under a new id to change it`,
      );
    }
  }
}
