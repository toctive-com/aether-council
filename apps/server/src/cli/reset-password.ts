/**
 * Operator command: resets a user's password and signs them out everywhere.
 *
 *   pnpm --filter @aether/server user:reset-password <email>        # generates one
 *   printf '%s' 'new password' | pnpm --filter @aether/server user:reset-password <email>
 *   docker compose exec server node apps/server/dist/cli/reset-password.js <email>
 *
 * A generated password is printed once; hand it over privately. The user can change it
 * under Settings → Password. Exit codes: 0 done, 1 refused (unknown account, weak
 * password), 2 usage.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resetPassword } from '../auth/reset-password.js';
import { DEFAULT_DATABASE_URL } from '../config.js';
import { createDatabase } from '../persistence/db.js';
import { UsersRepository } from '../persistence/users-repository.js';

// Same .env as the server (repo root); real environment variables win.
const envFile = fileURLToPath(new URL('../../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Piped input, if any (`docker exec` without -i gives an empty stdin). */
async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
}

const email = process.argv[2];
if (!email || email.startsWith('-')) {
  console.error(
    'Usage: reset-password <email>   (pipe a new password on stdin, or one is generated)',
  );
  process.exit(2);
}

const piped = await readStdin();
const generated = piped === '';
const password = generated ? randomBytes(15).toString('base64url') : piped;

const database = createDatabase(process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL, { max: 1 });
try {
  const result = await resetPassword(new UsersRepository(database.db), email, password);
  if (!result.ok) {
    console.error(result.message);
    process.exitCode = 1;
  } else {
    const lines = [
      `Password reset for ${result.user.email}; ${result.signedOut} signed-in session(s) ended.`,
      ...(generated
        ? [
            `Temporary password: ${password}`,
            'Share it privately; they can change it under Settings → Password.',
          ]
        : []),
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
  }
} finally {
  await database.close();
}
