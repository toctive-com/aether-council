import {
  Inject,
  Injectable,
  UseGuards,
  createParamDecorator,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { AuthUser } from '@aether/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { SESSION_COOKIE, readCookie, sessionCookie } from '../../auth/session-cookie.js';
import { ApiError } from '../../common/api-error.js';
import { SERVER_CONFIG } from '../../common/tokens.js';
import type { ServerConfig } from '../../config.js';
import { AuthService } from './auth.service.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in user, or null for a guest. Set by `CurrentUserGuard` on every route. */
    user?: AuthUser | null;
    /** Hashed id of the auth session the cookie named (for logout). */
    authSessionId?: string;
  }
}

/**
 * Global guard that never rejects: it resolves the session cookie into `request.user` and
 * renews the cookie when the session slid forward. Routes that need an account add
 * `@RequireUser()`.
 */
@Injectable()
export class CurrentUserGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    @Inject(SERVER_CONFIG) private readonly config: ServerConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    request.user = null;
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (!token) return true;
    const resolved = await this.auth.resolve(token);
    if (!resolved) return true;
    request.user = resolved.user;
    request.authSessionId = resolved.sessionId;
    if (resolved.renewedUntil) {
      http
        .getResponse<FastifyReply>()
        .header(
          'set-cookie',
          sessionCookie(token, resolved.renewedUntil, { secure: this.config.auth.secureCookies }),
        );
    }
    return true;
  }
}

/** Rejects guests with 401 AUTH_REQUIRED. Runs after `CurrentUserGuard`. */
@Injectable()
export class SignedInGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.switchToHttp().getRequest<FastifyRequest>().user) return true;
    throw ApiError.unauthorized('AUTH_REQUIRED', 'Sign in to do this');
  }
}

/** Route or controller decorator: the handler needs a signed-in user. */
export const RequireUser = () => UseGuards(SignedInGuard);

/** The signed-in user, or null for a guest. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthUser | null =>
    context.switchToHttp().getRequest<FastifyRequest>().user ?? null,
);

/** The signed-in user on a `@RequireUser()` route (never null there). */
export const SignedInUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthUser => {
    const user = context.switchToHttp().getRequest<FastifyRequest>().user;
    if (!user) throw ApiError.unauthorized('AUTH_REQUIRED', 'Sign in to do this');
    return user;
  },
);
