import { describe, expect, it } from 'vitest';
import { LoginThrottle } from './login-throttle.js';

function setup(maxKeys?: number) {
  let now = 1_000_000;
  const throttle = new LoginThrottle({
    maxFailures: 3,
    windowMs: 60_000,
    now: () => now,
    ...(maxKeys ? { maxKeys } : {}),
  });
  return { throttle, advance: (ms: number) => (now += ms) };
}

describe('LoginThrottle', () => {
  it('blocks a key after the allowed failures until the window ends', () => {
    const { throttle, advance } = setup();
    for (let i = 0; i < 3; i++) {
      expect(throttle.retryAfterMs('ip:1')).toBe(0);
      throttle.recordFailure('ip:1');
    }
    expect(throttle.retryAfterMs('ip:1')).toBe(60_000);
    advance(59_000);
    expect(throttle.retryAfterMs('ip:1')).toBe(1_000);
    advance(1_000);
    expect(throttle.retryAfterMs('ip:1')).toBe(0);
  });

  it('keeps keys independent and forgets a key on reset', () => {
    const { throttle } = setup();
    for (let i = 0; i < 3; i++) throttle.recordFailure('email:a');
    expect(throttle.retryAfterMs('email:b')).toBe(0);
    throttle.reset('email:a');
    expect(throttle.retryAfterMs('email:a')).toBe(0);
  });

  it('drops the oldest key when full', () => {
    const { throttle } = setup(2);
    for (let i = 0; i < 3; i++) throttle.recordFailure('a');
    throttle.recordFailure('b');
    throttle.recordFailure('c');
    expect(throttle.retryAfterMs('a')).toBe(0);
  });

  it('admits attempts up front for every key, or for none', () => {
    const { throttle } = setup();
    expect(throttle.admit(['ip:1', 'email:a'])).toBe(0);
    expect(throttle.admit(['ip:1', 'email:a'])).toBe(0);
    expect(throttle.admit(['ip:2', 'email:a'])).toBe(0);
    // email:a has used its three attempts, though none has finished yet.
    expect(throttle.admit(['ip:3', 'email:a'])).toBe(60_000);
    expect(throttle.retryAfterMs('ip:3')).toBe(0);
    expect(throttle.admit(['ip:3'])).toBe(0);
  });

  it('forgives a successful attempt', () => {
    const { throttle } = setup();
    for (let i = 0; i < 3; i++) expect(throttle.admit(['ip:1'])).toBe(0);
    expect(throttle.retryAfterMs('ip:1')).toBe(60_000);
    throttle.forgive('ip:1');
    expect(throttle.admit(['ip:1'])).toBe(0);
    for (let i = 0; i < 3; i++) throttle.forgive('ip:1');
    throttle.forgive('ip:1');
    expect(throttle.admit(['ip:1'])).toBe(0);
  });
});
