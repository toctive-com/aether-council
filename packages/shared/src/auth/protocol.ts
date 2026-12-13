import { z } from 'zod';

/**
 * Contracts for accounts and sign-in. The session itself is an HttpOnly cookie the browser
 * never reads; these shapes are only the JSON bodies.
 */

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 256;
export const DISPLAY_NAME_MAX_LENGTH = 60;

/** Lower-cased and trimmed so "Ann@X.com " and "ann@x.com" are one account. */
export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'The email address is too long')
  .pipe(z.email('Enter a valid email address'));

export const PasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`);

export const DisplayNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter a name')
  .max(DISPLAY_NAME_MAX_LENGTH, `Use at most ${DISPLAY_NAME_MAX_LENGTH} characters`);

export const SignupBodySchema = z.strictObject({
  email: EmailSchema,
  password: PasswordSchema,
  displayName: DisplayNameSchema,
});
export type SignupBody = z.infer<typeof SignupBodySchema>;

/** Login does not re-check password rules: an old password must still be accepted. */
export const LoginBodySchema = z.strictObject({
  email: EmailSchema,
  password: z.string().min(1, 'Enter your password').max(PASSWORD_MAX_LENGTH),
});
export type LoginBody = z.infer<typeof LoginBodySchema>;

/** `POST /api/auth/password`: the new password must meet the rules; the current one need not. */
export const ChangePasswordBodySchema = z.strictObject({
  currentPassword: z.string().min(1, 'Enter your current password').max(PASSWORD_MAX_LENGTH),
  newPassword: PasswordSchema,
});
export type ChangePasswordBody = z.infer<typeof ChangePasswordBodySchema>;

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
}

/** `GET /api/auth/me`: who the cookie belongs to; `user` is null for guests. */
export interface AuthMeResponse {
  user: AuthUser | null;
  /** Whether new accounts can be created (SIGNUP_ENABLED). */
  signupEnabled: boolean;
}

/** Signup and login both answer with the signed-in user. */
export interface AuthSessionResponse {
  user: AuthUser;
}
