import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { CurrentUserGuard, SignedInGuard } from './current-user.js';

/**
 * Accounts and sign-in. `CurrentUserGuard` runs globally so every handler can read the
 * user; it is global so other modules can use `@RequireUser()` without importing this one.
 */
@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthService, SignedInGuard, { provide: APP_GUARD, useClass: CurrentUserGuard }],
  exports: [AuthService, SignedInGuard],
})
export class AuthModule {}
