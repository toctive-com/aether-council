import { useSyncExternalStore } from 'react';

export type WebGLSupport = 'unknown' | 'supported' | 'unsupported';

/**
 * True when the browser can create a WebGL2 (or WebGL1) context. Creating a throwaway
 * context is the only reliable check: `'WebGLRenderingContext' in window` is true even
 * where the GPU is blocklisted or hardware acceleration is off.
 */
export function detectWebGL(
  createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas'),
): boolean {
  try {
    const canvas = createCanvas();
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext(); // release it right away
    return true;
  } catch {
    return false;
  }
}

let cachedSupport: Exclude<WebGLSupport, 'unknown'> | null = null;

function clientSupport(): Exclude<WebGLSupport, 'unknown'> {
  if (cachedSupport === null) {
    const forced2d = new URLSearchParams(window.location.search).get('view') === '2d';
    cachedSupport = !forced2d && detectWebGL() ? 'supported' : 'unsupported';
  }
  return cachedSupport;
}

const noSubscription = () => () => {};

/**
 * WebGL support for the current browser: `unknown` while server rendering and hydrating
 * (so markup matches), then detected once per page load. `?view=2d` forces the 2D hall,
 * which also makes the fallback easy to test.
 */
export function useWebGLSupport(): WebGLSupport {
  return useSyncExternalStore<WebGLSupport>(noSubscription, clientSupport, () => 'unknown');
}
