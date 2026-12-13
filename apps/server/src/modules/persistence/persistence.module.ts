import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { PRESET_COUNCILS } from '@aether/shared';
import { DATABASE, SERVER_CONFIG } from '../../common/tokens.js';
import type { ServerConfig } from '../../config.js';
import { CouncilsRepository } from '../../persistence/councils-repository.js';
import { createDatabase, runMigrations, type DatabaseHandle } from '../../persistence/db.js';
import { SessionsRepository } from '../../persistence/sessions-repository.js';
import { UserSettingsRepository } from '../../persistence/user-settings-repository.js';
import { UsersRepository } from '../../persistence/users-repository.js';

/**
 * Opens the pool, applies migrations (when AUTO_MIGRATE is on) and re-seeds the built-in
 * councils before any request is served. Repositories are plain classes provided here.
 */
@Global()
@Module({
  providers: [
    {
      provide: DATABASE,
      inject: [SERVER_CONFIG],
      useFactory: async (config: ServerConfig): Promise<DatabaseHandle> => {
        const handle = createDatabase(config.databaseUrl);
        try {
          if (config.autoMigrate) await runMigrations(handle.db);
          await new CouncilsRepository(handle.db).seedPresets(PRESET_COUNCILS);
        } catch (error) {
          await handle.close();
          throw error;
        }
        return handle;
      },
    },
    {
      provide: CouncilsRepository,
      inject: [DATABASE],
      useFactory: (handle: DatabaseHandle) => new CouncilsRepository(handle.db),
    },
    {
      provide: SessionsRepository,
      inject: [DATABASE],
      useFactory: (handle: DatabaseHandle) => new SessionsRepository(handle.db),
    },
    {
      provide: UsersRepository,
      inject: [DATABASE],
      useFactory: (handle: DatabaseHandle) => new UsersRepository(handle.db),
    },
    {
      provide: UserSettingsRepository,
      inject: [DATABASE],
      useFactory: (handle: DatabaseHandle) => new UserSettingsRepository(handle.db),
    },
  ],
  exports: [
    DATABASE,
    CouncilsRepository,
    SessionsRepository,
    UsersRepository,
    UserSettingsRepository,
  ],
})
export class PersistenceModule implements OnApplicationShutdown {
  private readonly logger = new Logger(PersistenceModule.name);

  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle) {}

  async onApplicationShutdown(): Promise<void> {
    await this.handle.close();
    this.logger.log('Database pool closed');
  }
}
