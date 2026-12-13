import { describe, expect, it } from 'vitest';
import { SecretBox } from './secret-box.js';

const SECRET = 'x'.repeat(48);

describe('SecretBox', () => {
  it('round-trips and never stores the plaintext', () => {
    const box = new SecretBox(SECRET, 'openrouter-key');
    const sealed = box.seal('sk-or-v1-secret', 'user-1');
    expect(sealed).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(sealed).not.toContain('secret');
    expect(box.open(sealed, 'user-1')).toBe('sk-or-v1-secret');
  });

  it('uses a fresh IV every time', () => {
    const box = new SecretBox(SECRET, 'p');
    expect(box.seal('same', 'u')).not.toBe(box.seal('same', 'u'));
  });

  it('refuses another context, purpose or secret, and tampering', () => {
    const box = new SecretBox(SECRET, 'openrouter-key');
    const sealed = box.seal('sk-or-v1-secret', 'user-1');
    expect(box.open(sealed, 'user-2')).toBeNull();
    expect(new SecretBox(SECRET, 'other-purpose').open(sealed, 'user-1')).toBeNull();
    expect(new SecretBox('y'.repeat(48), 'openrouter-key').open(sealed, 'user-1')).toBeNull();
    const [v, iv, tag, body] = sealed.split('.');
    const flipped = body!.startsWith('A') ? `B${body!.slice(1)}` : `A${body!.slice(1)}`;
    expect(box.open([v, iv, tag, flipped].join('.'), 'user-1')).toBeNull();
    expect(box.open('garbage', 'user-1')).toBeNull();
  });
});
