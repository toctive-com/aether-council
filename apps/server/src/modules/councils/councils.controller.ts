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
import {
  CloneCouncilBodySchema,
  CouncilIdSchema,
  parseCouncilConfig,
  type AuthUser,
  type CloneCouncilBody,
  type CouncilConfig,
} from '@aether/shared';
import { z } from 'zod';
import { canSeeCouncil, ownsCouncil } from '../../auth/access.js';
import { ApiError } from '../../common/api-error.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { CouncilsRepository, type CouncilRecord } from '../../persistence/councils-repository.js';
import { CurrentUser, RequireUser, SignedInUser } from '../auth/current-user.js';

export interface CouncilSummary {
  id: string;
  name: string;
  description: string;
  isPreset: boolean;
  /** Owning account; null for presets. Only ever the caller's own id or null. */
  ownerId: string | null;
  agentCount: number;
  updatedAt: string;
}

const idPipe = new ZodValidationPipe(CouncilIdSchema);
/** No body means "pick everything for me". */
const clonePipe = new ZodValidationPipe(z.preprocess((b) => b ?? {}, CloneCouncilBodySchema));

/** Validates untrusted council JSON, turning schema issues into a 422 with field paths. */
function requireValidCouncil(body: unknown): CouncilConfig {
  const result = parseCouncilConfig(body);
  if (!result.ok) throw ApiError.invalid('The council configuration is invalid', result.issues);
  return result.council;
}

const notFound = (id: string) => ApiError.notFound('COUNCIL_NOT_FOUND', `No council "${id}"`);

/**
 * Councils. Presets are shared, read-only templates; every other council belongs to the
 * account that created it and is invisible to everyone else (404, never 403, so ids of
 * other people's councils do not leak). See auth/access.ts.
 */
@Controller('councils')
export class CouncilsController {
  constructor(private readonly councils: CouncilsRepository) {}

  @Get()
  async list(@CurrentUser() user: AuthUser | null): Promise<CouncilSummary[]> {
    const records = await this.councils.listVisible(user?.id ?? null);
    return records.map(({ id, name, description, isPreset, ownerId, config, updatedAt }) => ({
      id,
      name,
      description,
      isPreset,
      ownerId,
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
  async get(
    @Param('id', idPipe) id: string,
    @CurrentUser() user: AuthUser | null,
  ): Promise<CouncilRecord> {
    const record = await this.councils.get(id);
    if (!record || !canSeeCouncil(record, user?.id ?? null)) throw notFound(id);
    return record;
  }

  @Post()
  @RequireUser()
  async create(@Body() body: unknown, @SignedInUser() user: AuthUser): Promise<CouncilRecord> {
    const config = requireValidCouncil(body);
    const record = await this.councils.create(config, user.id);
    if (!record) throw await this.idTaken(config.id);
    return record;
  }

  /** Copies a visible council (usually a template) into a new council the caller owns. */
  @Post(':id/clone')
  @RequireUser()
  async clone(
    @Param('id', idPipe) id: string,
    @Body(clonePipe) body: CloneCouncilBody,
    @SignedInUser() user: AuthUser,
  ): Promise<CouncilRecord> {
    const source = await this.councils.get(id);
    if (!source || !canSeeCouncil(source, user.id)) throw notFound(id);
    const name = body.name ?? `${source.name} (copy)`.slice(0, 80);
    const newId = body.id ?? (await this.councils.freeId(body.name ?? `${source.id}-copy`));
    const config = requireValidCouncil({ ...source.config, id: newId, name });
    const record = await this.councils.create(config, user.id);
    if (!record) throw await this.idTaken(newId);
    return record;
  }

  @Put(':id')
  @RequireUser()
  async update(
    @Param('id', idPipe) id: string,
    @Body() body: unknown,
    @SignedInUser() user: AuthUser,
  ): Promise<CouncilRecord> {
    const config = requireValidCouncil(body);
    if (config.id !== id) {
      throw ApiError.invalid('The council id cannot change', [
        { path: 'id', message: `Expected "${id}"` },
      ]);
    }
    await this.requireOwned(id, user.id);
    const record = await this.councils.update(config);
    if (!record) throw notFound(id);
    return record;
  }

  @Delete(':id')
  @RequireUser()
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', idPipe) id: string, @SignedInUser() user: AuthUser): Promise<void> {
    await this.requireOwned(id, user.id);
    await this.councils.delete(id);
  }

  private async requireOwned(id: string, userId: string): Promise<CouncilRecord> {
    const existing = await this.councils.get(id);
    if (!existing || !canSeeCouncil(existing, userId)) throw notFound(id);
    if (!ownsCouncil(existing, userId)) {
      throw ApiError.forbidden(
        'PRESET_READ_ONLY',
        `"${existing.name}" is built in; save a copy under a new id to change it`,
      );
    }
    return existing;
  }

  /** 409 with a free id to retry with; ids are global, so another account may hold it. */
  private async idTaken(id: string): Promise<ApiError> {
    const suggestion = await this.councils.freeId(id);
    return new ApiError(
      HttpStatus.CONFLICT,
      'COUNCIL_EXISTS',
      `The council id "${id}" is already taken`,
      [{ path: 'id', message: `"${id}" is taken; try "${suggestion}"` }],
    );
  }
}
