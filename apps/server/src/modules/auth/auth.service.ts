import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { AuthUser, ChangePasswordBody, LoginBody, SignupBody } from '@aether/shared';
import { LoginThrottle } from '../../auth/login-throttle.js';
import {
  hashPassword,
  needsRehash,
  verifyAgainstDummy,
  verifyPassword,
} from '../../auth/password.js';
import {
  SESSION_RENEW_AFTER_MS,
  SESSION_TTL_MS,
  hashSessionToken,
  isWellFormedToken,
  newSessionToken,
} from '../../auth/session-cookie.js';
import { ApiError } from '../../common/api-error.js';
import { CLOCK, SERVER_CONFIG } from '../../common/tokens.js';
import type { ServerConfig } from '../../config.js';
import type { Clock } from '../../orchestrator/clock.js';
import { UsersRepository } from '../../persistence/users-repository.js';

/** A freshly issued session: the raw token goes into the cookie and nowhere else. */
export interface IssuedSession {
  user: AuthUser;
  token: string;
  expiresAt: Date;
}

/** What a cookie resolved to. `renewedUntil` is set when the expiry was just extended. */
export interface ResolvedSession {
  user: AuthUser;
  sessionId: string;
  renewedUntil?: Date;
}

/** Ten failures per key per 15 minutes, keyed by client IP and by email separately. */
export const LOGIN_THROTTLE = { maxFailures: 10, windowMs: 15 * 60_000 } as const;

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuthService.name);
  private readonly throttle: LoginThrottle;

  constructor(
    private readonly users: UsersRepository,
    @Inject(SERVER_CONFIG) private readonly config: ServerConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {
    this.throttle = new LoginThrottle({ ...LOGIN_THROTTLE, now: () => this.nowMs() });
  }

  /** Housekeeping: expired sessions are useless, so drop them on every start. */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const removed = await this.users.deleteExpiredSessions();
      if (removed > 0) this.logger.log(`Removed ${removed} expired sign-in session(s)`);
    } catch (error) {
      this.logger.warn(`Could not remove expired sessions: ${String(error)}`);
    }
  }

  get signupEnabled(): boolean {
    return this.config.auth.signupEnabled;
  }

  async signup(body: SignupBody): Promise<IssuedSession> {
    if (!this.signupEnabled)
      throw ApiError.forbidden('SIGNUP_DISABLED', 'New accounts are not being accepted');
    const user = await this.users.create({
      id: randomUUID(),
      email: body.email,
      displayName: body.displayName,
      passwordHash: await hashPassword(body.password),
    });
    if (!user) throw ApiError.conflict('EMAIL_TAKEN', 'An account with this email already exists');
    this.logger.log(`Account created: ${user.id}`);
    if (await this.users.claimUnownedIfFirst(user.id)) {
      this.logger.log(`First account ${user.id} took ownership of existing councils and sessions`);
    }
    return this.issue(user);
  }

  /**
   * Admits a login attempt and counts it against the client IP and the email before any
   * password is checked (so parallel guesses are counted too). Returns the seconds to wait
   * when either is blocked; 0 means the attempt is admitted and `login` must follow.
   */
  admitLogin(ip: string, email: string): number {
    return Math.ceil(this.throttle.admit([`ip:${ip}`, `email:${email}`]) / 1000);
  }

  /**
   * Checks the password of an attempt `admitLogin` admitted; one generic error for unknown
   * email and wrong password alike. Success takes the attempt back.
   */
  async login(body: LoginBody, ip: string): Promise<IssuedSession> {
    const credentials = await this.users.findCredentialsByEmail(body.email);
    const ok = credentials
      ? await verifyPassword(body.password, credentials.passwordHash)
      : await verifyAgainstDummy(body.password);
    if (!credentials || !ok) {
      throw ApiError.unauthorized('INVALID_CREDENTIALS', 'Wrong email or password');
    }
    this.throttle.forgive(`ip:${ip}`);
    this.throttle.reset(`email:${body.email}`);
    if (needsRehash(credentials.passwordHash)) {
      await this.users.setPasswordHash(credentials.user.id, await hashPassword(body.password));
    }
    return this.issue(credentials.user);
  }

  /**
   * Changes the signed-in user's password after checking the current one, and signs out
   * every other session (a stolen session does not survive a password change). Wrong
   * guesses count toward the same throttle as sign-in, keyed by account.
   */
  async changePassword(
    userId: string,
    currentSessionId: string,
    body: ChangePasswordBody,
  ): Promise<{ signedOut: number }> {
    const key = `password:${userId}`;
    // Counted before the check, so parallel guesses cannot all get in first.
    if (this.throttle.admit([key]) > 0) {
      throw ApiError.tooManyRequests(
        'TOO_MANY_ATTEMPTS',
        'Too many wrong passwords. Try again in a few minutes.',
      );
    }
    const credentials = await this.users.findCredentialsById(userId);
    if (!credentials || !(await verifyPassword(body.currentPassword, credentials.passwordHash))) {
      throw ApiError.invalid('Your current password is not right.', [
        { path: 'currentPassword', message: 'This is not your current password' },
      ]);
    }
    this.throttle.reset(key);
    await this.users.setPasswordHash(userId, await hashPassword(body.newPassword));
    const signedOut = await this.users.deleteSessionsOfUser(userId, currentSessionId);
    this.logger.log(`Password changed: ${userId} (${signedOut} other session(s) signed out)`);
    return { signedOut };
  }

  async logout(sessionId: string): Promise<void> {
    await this.users.deleteSession(sessionId);
  }

  /** Looks up a cookie token; renews the session when more than half its life has passed. */
  async resolve(token: string): Promise<ResolvedSession | null> {
    if (!isWellFormedToken(token)) return null;
    const sessionId = hashSessionToken(token);
    const found = await this.users.findSession(sessionId);
    if (!found) return null;
    const now = this.nowMs();
    if (found.expiresAt.getTime() - now > SESSION_TTL_MS - SESSION_RENEW_AFTER_MS) {
      return { user: found.user, sessionId };
    }
    const renewedUntil = new Date(now + SESSION_TTL_MS);
    await this.users.renewSession(sessionId, renewedUntil);
    return { user: found.user, sessionId, renewedUntil };
  }

  private nowMs(): number {
    return Date.parse(this.clock.now());
  }

  private async issue(user: AuthUser): Promise<IssuedSession> {
    const token = newSessionToken();
    const expiresAt = new Date(this.nowMs() + SESSION_TTL_MS);
    await this.users.createSession({ id: hashSessionToken(token), userId: user.id, expiresAt });
    return { user, token, expiresAt };
  }
}
