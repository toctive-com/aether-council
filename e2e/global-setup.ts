import pg from 'pg';

export const TEST_DATABASE_URL =
  process.env.DATABASE_URL_TEST ?? 'postgres://aether:aether@localhost:5442/aether_test';

/**
 * E2E must not depend on what other suites left in the shared test database: clear session
 * data, assistant conversations, accounts and user-made councils (presets are re-seeded by the server on boot). Skips quietly on
 * a fresh database that has not been migrated yet.
 */
export default async function globalSetup(): Promise<void> {
  const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ ready: boolean }>(
      "select to_regclass('public.sessions') is not null as ready",
    );
    if (rows[0]?.ready) {
      await client.query(
        'truncate session_events, sessions; delete from councils where not is_preset',
      );
    }
    const { rows: assistant } = await client.query<{ ready: boolean }>(
      "select to_regclass('public.assistant_conversations') is not null as ready",
    );
    // Messages and proposals cascade from their conversation.
    if (assistant[0]?.ready) await client.query('truncate assistant_conversations cascade');
    const { rows: accounts } = await client.query<{ ready: boolean }>(
      "select to_regclass('public.users') is not null as ready",
    );
    // Accounts last: their councils, sessions, chats and settings cascade with them.
    if (accounts[0]?.ready) {
      await client.query('delete from auth_sessions; delete from users');
      // The first account on a server takes over ownerless data (guest sessions included).
      // A placeholder that can never sign in takes that role, so a test that signs up first
      // cannot claim the guest sessions other tests are using in parallel.
      await client.query(
        `insert into users (id, email, display_name, password_hash)
         values ('e2e-placeholder', 'placeholder@e2e.invalid', 'E2E placeholder', 'not-a-hash')`,
      );
    }
  } finally {
    await client.end();
  }
}
