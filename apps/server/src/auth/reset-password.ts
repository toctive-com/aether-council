import { EmailSchema, PasswordSchema, type AuthUser } from '@aether/shared';
import type { UsersRepository } from '../persistence/users-repository.js';
import { hashPassword } from './password.js';

export type ResetPasswordResult =
  { ok: true; user: AuthUser; signedOut: number } | { ok: false; message: string };

/**
 * The operator's way back in for a user who forgot their password: sets a new one and signs
 * the account out everywhere. There is no email-based reset (the server sends no email).
 */
export async function resetPassword(
  users: UsersRepository,
  rawEmail: string,
  password: string,
): Promise<ResetPasswordResult> {
  const email = EmailSchema.safeParse(rawEmail);
  if (!email.success) return { ok: false, message: `"${rawEmail}" is not an email address.` };
  const valid = PasswordSchema.safeParse(password);
  if (!valid.success) return { ok: false, message: valid.error.issues[0]!.message };
  const credentials = await users.findCredentialsByEmail(email.data);
  if (!credentials) return { ok: false, message: `There is no account for ${email.data}.` };
  await users.setPasswordHash(credentials.user.id, await hashPassword(password));
  const signedOut = await users.deleteSessionsOfUser(credentials.user.id);
  return { ok: true, user: credentials.user, signedOut };
}
