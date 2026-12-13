import { describe, expect, it } from 'vitest';
import {
  SESSION_COOKIE,
  clearedSessionCookie,
  hashSessionToken,
  isWellFormedToken,
  newSessionToken,
  readCookie,
  sessionCookie,
} from './session-cookie.js';

describe('session tokens', () => {
  it('are 43 URL-safe characters and unique', () => {
    const a = newSessionToken();
    expect(isWellFormedToken(a)).toBe(true);
    expect(a).not.toBe(newSessionToken());
  });

  it('hash deterministically and never to the token itself', () => {
    const token = newSessionToken();
    expect(hashSessionToken(token)).toBe(hashSessionToken(token));
    expect(hashSessionToken(token)).not.toBe(token);
  });

  it('rejects malformed tokens before any lookup', () => {
    expect(isWellFormedToken('')).toBe(false);
    expect(isWellFormedToken('a'.repeat(42))).toBe(false);
    expect(isWellFormedToken(`${'a'.repeat(42)};`)).toBe(false);
  });
});

describe('readCookie', () => {
  it('finds one cookie among several', () => {
    const header = `theme=dark; ${SESSION_COOKIE}=abc-123; other="quoted"`;
    expect(readCookie(header, SESSION_COOKIE)).toBe('abc-123');
    expect(readCookie(header, 'other')).toBe('quoted');
    expect(readCookie(header, 'missing')).toBeUndefined();
    expect(readCookie(undefined, SESSION_COOKIE)).toBeUndefined();
  });

  it('does not match a cookie whose name merely ends with the name', () => {
    expect(readCookie(`x${SESSION_COOKIE}=nope`, SESSION_COOKIE)).toBeUndefined();
  });

  it('ignores undecodable values', () => {
    expect(readCookie(`${SESSION_COOKIE}=%E0%A4%A`, SESSION_COOKIE)).toBeUndefined();
  });
});

describe('Set-Cookie values', () => {
  it('are HttpOnly, SameSite=Lax and Secure only when asked', () => {
    const expires = new Date(Date.now() + 60_000);
    const plain = sessionCookie('tok', expires, { secure: false });
    expect(plain).toMatch(/^aether_session=tok; Path=\/; HttpOnly; SameSite=Lax; Max-Age=(59|60);/);
    expect(plain).not.toContain('Secure');
    expect(sessionCookie('tok', expires, { secure: true })).toMatch(/; Secure$/);
  });

  it('clearing expires the cookie immediately', () => {
    expect(clearedSessionCookie({ secure: false })).toContain('Max-Age=0');
  });
});
