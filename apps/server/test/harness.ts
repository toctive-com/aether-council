import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import { loadServerConfig, type ServerConfig } from '../src/config.js';
import { createApp, type CreateAppOptions } from '../src/create-app.js';

export const TEST_DATABASE_URL =
  process.env.DATABASE_URL_TEST ?? 'postgres://aether:aether@localhost:5442/aether_test';
export const WEB_ORIGIN = 'http://localhost:3000';

export function testConfig(overrides: Record<string, string> = {}): ServerConfig {
  return loadServerConfig({
    DATABASE_URL: TEST_DATABASE_URL,
    WEB_ORIGIN,
    TIMING_SCALE: '0',
    AUTO_MIGRATE: 'true',
    ...overrides,
  });
}

/** Boots the full app (migrations + preset seeding) against the test database. */
export async function startApp(options: CreateAppOptions & { env?: Record<string, string> } = {}) {
  const { env, ...rest } = options;
  const app: NestFastifyApplication = await createApp(testConfig(env), { logger: false, ...rest });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

/**
 * Empties session data, assistant conversations, user councils and accounts; presets are re-seeded on
 * the next boot. Tables a fresh database has not migrated yet are skipped.
 */
export async function resetDatabase(): Promise<void> {
  const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    const exists = async (table: string) => {
      const { rows } = await client.query<{ exists: boolean }>(
        'select to_regclass($1) is not null as exists',
        [`public.${table}`],
      );
      return rows[0]?.exists === true;
    };
    if (await exists('sessions'))
      await client.query(
        'truncate session_events, sessions; delete from councils where not is_preset',
      );
    if (await exists('assistant_conversations'))
      await client.query(
        'truncate assistant_messages, assistant_proposals, assistant_conversations',
      );
    // Not TRUNCATE … CASCADE: that would empty every referencing table, presets included.
    if (await exists('users')) await client.query('delete from auth_sessions; delete from users');
  } finally {
    await client.end();
  }
}

export async function waitFor<T>(
  probe: () => Promise<T | undefined>,
  timeoutMs = 5000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** The `name=value` part of a response's Set-Cookie header, ready to send back as Cookie. */
export function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const header = res.headers['set-cookie'];
  const first: unknown = Array.isArray(header) ? header[0] : header;
  return typeof first === 'string' ? (first.split(';')[0] ?? '') : '';
}

/** Signs up a fresh account and returns its cookie. */
export async function signUp(
  app: NestFastifyApplication,
  email = 'ann@example.com',
  password = 'a long enough password',
): Promise<{ cookie: string; userId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    payload: { email, password, displayName: email.split('@')[0] },
  });
  if (res.statusCode !== 201) throw new Error(`signup failed: ${res.statusCode} ${res.body}`);
  return { cookie: cookieFrom(res), userId: res.json<{ user: { id: string } }>().user.id };
}
