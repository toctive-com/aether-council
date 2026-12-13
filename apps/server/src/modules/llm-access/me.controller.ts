import { Body, Controller, Delete, Get, Put } from '@nestjs/common';
import {
  SaveOpenRouterKeyBodySchema,
  UpdateSettingsBodySchema,
  type AuthUser,
  type SaveOpenRouterKeyBody,
  type UpdateSettingsBody,
  type UserSettings,
} from '@aether/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { RequireUser, SignedInUser } from '../auth/current-user.js';
import { LlmAccessService } from './llm-access.service.js';

const settingsPipe = new ZodValidationPipe(UpdateSettingsBodySchema);
const keyPipe = new ZodValidationPipe(SaveOpenRouterKeyBodySchema);

/** The signed-in user's own settings. The OpenRouter key is write-only. */
@Controller('me')
@RequireUser()
export class MeController {
  constructor(private readonly access: LlmAccessService) {}

  @Get('settings')
  settings(@SignedInUser() user: AuthUser): Promise<UserSettings> {
    return this.access.settingsFor(user.id);
  }

  @Put('settings')
  update(
    @Body(settingsPipe) body: UpdateSettingsBody,
    @SignedInUser() user: AuthUser,
  ): Promise<UserSettings> {
    return this.access.setDefaultModels(user.id, body.defaultModels);
  }

  /** Checks the key with OpenRouter before storing it (encrypted). */
  @Put('openrouter-key')
  saveKey(
    @Body(keyPipe) body: SaveOpenRouterKeyBody,
    @SignedInUser() user: AuthUser,
  ): Promise<UserSettings> {
    return this.access.saveOpenRouterKey(user.id, body.key);
  }

  @Delete('openrouter-key')
  removeKey(@SignedInUser() user: AuthUser): Promise<UserSettings> {
    return this.access.removeOpenRouterKey(user.id);
  }
}
