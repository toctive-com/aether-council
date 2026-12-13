/**
 * Who may see what. One place, so the councils API, sessions, exports and the assistant
 * cannot drift apart. `userId` is the signed-in user's id, or null for a guest.
 *
 * - Councils: presets are shared templates anyone can read and run; every other council is
 *   visible to its owner only. Only the owner can change or delete it (presets: nobody).
 * - Sessions: private to the account that started them. A guest's session has no owner and
 *   is reachable by its unguessable link only (it is never listed).
 */

export interface OwnedCouncil {
  isPreset: boolean;
  ownerId: string | null;
}

export interface OwnedSession {
  ownerId: string | null;
}

export function canSeeCouncil(council: OwnedCouncil, userId: string | null): boolean {
  return council.isPreset || (userId !== null && council.ownerId === userId);
}

export function ownsCouncil(council: OwnedCouncil, userId: string | null): boolean {
  return !council.isPreset && userId !== null && council.ownerId === userId;
}

export function canSeeSession(session: OwnedSession, userId: string | null): boolean {
  return session.ownerId === null || session.ownerId === userId;
}
