import { describe, expect, it, vi } from 'vitest';
import { detectWebGL } from './webgl';

const canvasWith = (contexts: Record<string, unknown>) => () =>
  ({ getContext: (kind: string) => contexts[kind] ?? null }) as unknown as HTMLCanvasElement;

describe('detectWebGL', () => {
  it('prefers WebGL2 and releases the probe context', () => {
    const loseContext = vi.fn();
    const gl = { getExtension: () => ({ loseContext }) };
    expect(detectWebGL(canvasWith({ webgl2: gl }))).toBe(true);
    expect(loseContext).toHaveBeenCalledOnce();
  });

  it('falls back to WebGL1', () => {
    expect(detectWebGL(canvasWith({ webgl: { getExtension: () => null } }))).toBe(true);
  });

  it('reports no support when no context can be created or creation throws', () => {
    expect(detectWebGL(canvasWith({}))).toBe(false);
    expect(
      detectWebGL(() => {
        throw new Error('blocked');
      }),
    ).toBe(false);
  });
});
