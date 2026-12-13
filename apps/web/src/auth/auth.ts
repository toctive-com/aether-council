import type { AuthMeResponse, AuthUser } from '@aether/shared';
import { redirect, useRouteContext } from '@tanstack/react-router';
import { authApi } from '../net/api';

/** Who is signed in (null for a guest), and whether new accounts can be made. */
export type AuthState = AuthMeResponse;

/** When the server cannot be asked, act as a guest; pages report the outage themselves. */
const UNKNOWN: AuthState = { user: null, signupEnabled: true };

let cached: Promise<AuthState> | null = null;

/**
 * The root route's view of the account. The browser asks once and reuses the answer on
 * every navigation until `forgetAuth()`; the server asks per request, since one server
 * renders pages for every visitor and must never share an answer between them.
 */
export function loadAuth(): Promise<AuthState> {
  if (import.meta.env.SSR) return authApi.me().catch(() => UNKNOWN);
  cached ??= authApi.me().catch(() => {
    cached = null; // try again on the next navigation
    return UNKNOWN;
  });
  return cached;
}

/** Call after signing in or out, before `router.invalidate()`. */
export function forgetAuth(): void {
  cached = null;
}

export function useAuth(): AuthState {
  return useRouteContext({ from: '__root__', select: (context) => context.auth });
}

export const useCurrentUser = (): AuthUser | null => useAuth().user;

/**
 * Only same-site paths are followed after signing in, so a crafted link cannot send a
 * user off to another site (`//evil.example` is protocol-relative, hence the second check).
 */
export function safeRedirect(target: string | undefined): string {
  if (!target || !target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\'))
    return '/councils';
  return target;
}

/** For a route's `beforeLoad`: guests go to the sign-in page and come back afterwards. */
export function requireSignedIn({
  context,
  location,
}: {
  context: { auth: AuthState };
  location: { href: string };
}): { user: AuthUser } {
  const { user } = context.auth;
  if (!user) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    throw redirect({ to: '/login', search: { redirect: location.href } });
  }
  return { user };
}
