import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ChangePasswordBodySchema,
  LoginBodySchema,
  SignupBodySchema,
  type AuthMeResponse,
  type AuthSessionResponse,
  type AuthUser,
  type ChangePasswordBody,
  type LoginBody,
  type SignupBody,
} from '@aether/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { clearedSessionCookie, sessionCookie } from '../../auth/session-cookie.js';
import { ApiError } from '../../common/api-error.js';
import { SERVER_CONFIG } from '../../common/tokens.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import type { ServerConfig } from '../../config.js';
import { AuthService, type IssuedSession } from './auth.service.js';
import { CurrentUser, RequireUser, SignedInUser } from './current-user.js';

const signupPipe = new ZodValidationPipe(SignupBodySchema);
const loginPipe = new ZodValidationPipe(LoginBodySchema);
const passwordPipe = new ZodValidationPipe(ChangePasswordBodySchema);

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(SERVER_CONFIG) private readonly config: ServerConfig,
  ) {}

  @Get('me')
  me(@CurrentUser() user: AuthUser | null): AuthMeResponse {
    return { user, signupEnabled: this.auth.signupEnabled };
  }

  @Post('signup')
  async signup(
    @Body(signupPipe) body: SignupBody,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthSessionResponse> {
    return this.startSession(reply, await this.auth.signup(body));
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(loginPipe) body: LoginBody,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthSessionResponse> {
    const wait = this.auth.loginRetryAfterSeconds(request.ip, body.email);
    if (wait > 0) {
      reply.header('retry-after', String(wait));
      throw ApiError.tooManyRequests(
        'TOO_MANY_ATTEMPTS',
        `Too many failed sign-in attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`,
      );
    }
    return this.startSession(reply, await this.auth.login(body, request.ip));
  }

  /** Changes the password; this session stays signed in, every other one is signed out. */
  @Post('password')
  @RequireUser()
  @HttpCode(HttpStatus.NO_CONTENT)
  async changePassword(
    @SignedInUser() user: AuthUser,
    @Body(passwordPipe) body: ChangePasswordBody,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    // CurrentUserGuard sets the session id together with the user; never missing here.
    const sessionId = request.authSessionId;
    if (!sessionId) throw ApiError.unauthorized('AUTH_REQUIRED', 'Sign in to continue');
    await this.auth.changePassword(user.id, sessionId, body);
  }

  /** Always succeeds and always clears the cookie, signed in or not. */
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    if (request.authSessionId) await this.auth.logout(request.authSessionId);
    reply.header('set-cookie', clearedSessionCookie({ secure: this.config.auth.secureCookies }));
  }

  private startSession(reply: FastifyReply, session: IssuedSession): AuthSessionResponse {
    reply.header(
      'set-cookie',
      sessionCookie(session.token, session.expiresAt, {
        secure: this.config.auth.secureCookies,
      }),
    );
    return { user: session.user };
  }
}
