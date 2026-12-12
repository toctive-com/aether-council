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
 * Empties session data, assistant conversations and user councils; presets are re-seeded on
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
