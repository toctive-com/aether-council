import type { AuthMeResponse, AuthSessionResponse } from '@aether/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetPassword } from '../src/auth/reset-password.js';
import { hashSessionToken } from '../src/auth/session-cookie.js';
import { LOGIN_THROTTLE } from '../src/modules/auth/auth.service.js';
import { createDatabase } from '../src/persistence/db.js';
import { UsersRepository } from '../src/persistence/users-repository.js';
import {
  TEST_DATABASE_URL,
  WEB_ORIGIN,
  cookieFrom,
  resetDatabase,
  signUp,
  startApp,
} from './harness.js';

let app: NestFastifyApplication;

beforeAll(async () => {
  await resetDatabase();
  app = await startApp();
});
beforeEach(resetDatabase);
afterAll(async () => {
  await app.close();
});

const me = async (cookie?: string) =>
  (
    await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      ...(cookie ? { headers: { cookie } } : {}),
    })
  ).json<AuthMeResponse>();

const login = (email: string, password: string, ip = '10.0.0.1') =>
  app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email, password },
    remoteAddress: ip,
  });

async function query<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) {
  const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    return (await client.query<T>(sql, params)).rows;
  } finally {
    await client.end();
  }
}

describe('/api/auth', () => {
  it('treats a request without a cookie as a guest', async () => {
    expect(await me()).toEqual({ user: null, signupEnabled: true });
  });

  it('signs up, sets an HttpOnly session cookie and knows the user afterwards', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: {
        email: ' Ann@Example.COM ',
        password: 'a long enough password',
        displayName: ' Ann ',
      },
    });
    expect(res.statusCode).toBe(201);
    const { user } = res.json<AuthSessionResponse>();
    expect(user).toMatchObject({ email: 'ann@example.com', displayName: 'Ann' });
    expect(user).not.toHaveProperty('passwordHash');
    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toMatch(/^aether_session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax;/);
    expect((await me(cookieFrom(res))).user).toEqual(user);
  });

  it('stores only a hash of the token and a scrypt password hash', async () => {
    const { cookie } = await signUp(app);
    const token = cookie.split('=')[1]!;
    const sessions = await query<{ id: string }>('select id from auth_sessions');
    expect(sessions.map((s) => s.id)).toEqual([hashSessionToken(token)]);
    const [row] = await query<{ password_hash: string }>('select password_hash from users');
    expect(row?.password_hash).toMatch(/^scrypt\$/);
  });

  it('rejects a taken email (any case) and invalid input', async () => {
    await signUp(app, 'ann@example.com');
    const taken = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'ANN@example.com', password: 'another long password', displayName: 'A' },
    });
    expect(taken.statusCode).toBe(409);
    expect(taken.json()).toMatchObject({ error: 'EMAIL_TAKEN' });

    const invalid = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'not-an-email', password: 'short', displayName: '' },
    });
    expect(invalid.statusCode).toBe(422);
    const paths = invalid.json<{ issues: { path: string }[] }>().issues.map((i) => i.path);
    expect(paths).toEqual(expect.arrayContaining(['email', 'password', 'displayName']));
  });

  it('logs in with the right password and refuses a wrong one with one generic error', async () => {
    await signUp(app, 'ann@example.com', 'a long enough password');
    const ok = await login('ANN@example.com', 'a long enough password');
    expect(ok.statusCode).toBe(200);
    expect((await me(cookieFrom(ok))).user?.email).toBe('ann@example.com');

    const wrong = await login('ann@example.com', 'not the password');
    const unknown = await login('nobody@example.com', 'whatever password');
    for (const res of [wrong, unknown]) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({
        error: 'INVALID_CREDENTIALS',
        message: 'Wrong email or password',
      });
    }
  });

  it('logout ends the session server-side and clears the cookie', async () => {
    const { cookie } = await signUp(app);
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect(res.statusCode).toBe(204);
    expect(String(res.headers['set-cookie'])).toContain('Max-Age=0');
    expect((await me(cookie)).user).toBeNull();
    expect(await query('select id from auth_sessions')).toEqual([]);
  });

  it('ignores an unknown, malformed or expired session cookie', async () => {
    const { cookie } = await signUp(app);
    expect((await me('aether_session=' + 'x'.repeat(43))).user).toBeNull();
    expect((await me('aether_session=garbage')).user).toBeNull();
    await query(`update auth_sessions set expires_at = now() - interval '1 second'`);
    expect((await me(cookie)).user).toBeNull();
  });

  it('renews a session in the second half of its life', async () => {
    const { cookie } = await signUp(app);
    await query(`update auth_sessions set expires_at = now() + interval '3 days'`);
    const res = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(String(res.headers['set-cookie'])).toContain(cookie);
    const [row] = await query<{ days: number }>(
      `select extract(day from expires_at - now())::int as days from auth_sessions`,
    );
    expect(row?.days).toBeGreaterThanOrEqual(29);

    const again = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(again.headers['set-cookie']).toBeUndefined();
  });

  it('throttles repeated failures per email with 429 and Retry-After', async () => {
    await signUp(app, 'throttled@example.com', 'a long enough password');
    for (let i = 0; i < LOGIN_THROTTLE.maxFailures; i++) {
      // Different IPs, so only the per-email counter trips.
      expect(
        (await login('throttled@example.com', 'wrong password', `10.1.0.${i}`)).statusCode,
      ).toBe(401);
    }
    const blocked = await login('throttled@example.com', 'a long enough password', '10.2.0.1');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ error: 'TOO_MANY_ATTEMPTS' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts parallel guesses before checking them', async () => {
    await signUp(app, 'burst@example.com', 'a long enough password');
    const statuses = await Promise.all(
      Array.from({ length: LOGIN_THROTTLE.maxFailures * 3 }, (_, i) =>
        login('burst@example.com', 'wrong password', `10.3.0.${i}`).then((r) => r.statusCode),
      ),
    );
    expect(statuses.filter((s) => s === 401)).toHaveLength(LOGIN_THROTTLE.maxFailures);
    expect(statuses.filter((s) => s === 429)).toHaveLength(LOGIN_THROTTLE.maxFailures * 2);
  });
});

describe('changing and resetting a password', () => {
  const changePassword = (cookie: string | undefined, payload: unknown) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/password',
      payload: payload as Record<string, string>,
      ...(cookie ? { headers: { cookie } } : {}),
    });

  it('needs the current password, keeps this session and signs out the others', async () => {
    const { cookie } = await signUp(app, 'ann@example.com', 'a long enough password');
    const other = cookieFrom(await login('ann@example.com', 'a long enough password'));

    expect((await changePassword(undefined, {})).statusCode).toBe(401);
    const wrong = await changePassword(cookie, {
      currentPassword: 'not it at all',
      newPassword: 'a brand new password',
    });
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json<{ issues: unknown[] }>().issues).toEqual([
      { path: 'currentPassword', message: 'This is not your current password' },
    ]);
    const weak = await changePassword(cookie, {
      currentPassword: 'a long enough password',
      newPassword: 'short',
    });
    expect(weak.statusCode).toBe(422);

    const res = await changePassword(cookie, {
      currentPassword: 'a long enough password',
      newPassword: 'a brand new password',
    });
    expect(res.statusCode).toBe(204);
    expect((await me(cookie)).user?.email).toBe('ann@example.com');
    expect((await me(other)).user).toBeNull();
    expect((await login('ann@example.com', 'a long enough password')).statusCode).toBe(401);
    expect((await login('ann@example.com', 'a brand new password')).statusCode).toBe(200);
  });

  it('the operator reset sets a password and signs the account out everywhere', async () => {
    const { cookie } = await signUp(app, 'ann@example.com', 'a long enough password');
    const database = createDatabase(TEST_DATABASE_URL, { max: 1 });
    try {
      const users = new UsersRepository(database.db);
      expect(await resetPassword(users, 'nobody@example.com', 'whatever long one')).toEqual({
        ok: false,
        message: 'There is no account for nobody@example.com.',
      });
      expect(await resetPassword(users, 'ann@example.com', 'short')).toMatchObject({
        ok: false,
      });
      const done = await resetPassword(users, ' ANN@example.com ', 'the operator chose this');
      expect(done).toMatchObject({ ok: true, signedOut: 1, user: { email: 'ann@example.com' } });
    } finally {
      await database.close();
    }
    expect((await me(cookie)).user).toBeNull();
    expect((await login('ann@example.com', 'the operator chose this')).statusCode).toBe(200);
  });
});

describe('closed registration', () => {
  it('refuses signup with 403 and says so on /me', async () => {
    const closed = await startApp({ env: { SIGNUP_ENABLED: 'false' } });
    try {
      const res = await closed.inject({
        method: 'POST',
        url: '/api/auth/signup',
        payload: { email: 'a@example.com', password: 'a long enough password', displayName: 'A' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: 'SIGNUP_DISABLED' });
      const status = (
        await closed.inject({ method: 'GET', url: '/api/auth/me' })
      ).json<AuthMeResponse>();
      expect(status).toEqual({ user: null, signupEnabled: false });
    } finally {
      await closed.close();
    }
  });
});

describe('CSRF Origin check', () => {
  const signup = (origin?: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'a@example.com', password: 'a long enough password', displayName: 'A' },
      ...(origin ? { headers: { origin } } : {}),
    });

  it('refuses a state-changing request from a foreign origin', async () => {
    const res = await signup('https://evil.example');
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: 'ORIGIN_FORBIDDEN' });
  });

  it('allows the web origin and requests without an Origin', async () => {
    expect((await signup(WEB_ORIGIN)).statusCode).toBe(201);
    await resetDatabase();
    expect((await signup()).statusCode).toBe(201);
  });

  it('lets reads through from anywhere and allows credentialed CORS for the web origin', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { origin: WEB_ORIGIN },
    });
    expect(res.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });
});

describe('client IP behind the web proxy (TRUST_PROXY=1)', () => {
  it('throttles by the address the edge proxy saw, not one the client made up', async () => {
    const proxied = await startApp({ env: { TRUST_PROXY: 'true' } });
    try {
      const attempt = (email: string, spoofed: string) =>
        proxied.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email, password: 'wrong password' },
          remoteAddress: '172.18.0.5', // the web container
          headers: { 'x-forwarded-for': `${spoofed}, 203.0.113.9` },
        });
      for (let i = 0; i < LOGIN_THROTTLE.maxFailures; i++) {
        // A fresh email and a fresh spoofed address every time: only the real IP repeats.
        expect((await attempt(`user${i}@example.com`, `198.51.100.${i}`)).statusCode).toBe(401);
      }
      const blocked = await attempt('someone-else@example.com', '198.51.100.250');
      expect(blocked.statusCode).toBe(429);
    } finally {
      await proxied.close();
    }
  });
});
