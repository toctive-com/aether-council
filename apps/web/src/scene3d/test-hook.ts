import type { AgentStatus } from '@aether/shared';

/**
 * Read-only scene state for end-to-end tests (`window.__aether`), so they can assert what
 * the WebGL canvas shows without pixel comparisons. Enabled only in builds made with
 * VITE_E2E=1.
 */
export interface AetherTestHook {
  hall: '2d' | '3d';
  agents: { id: string; status: AgentStatus; selected: boolean }[];
  camera: { preset: string; position: readonly number[]; target: readonly number[] } | null;
  /** Member holding the floor (speaker, else spotlight), lit by the spotlight cone. */
  floor: string | null;
  quality: 'high' | 'medium' | 'low';
  orbs: number;
  /** Whether the Head of Council is working (lit), or null when the hall shows no Head. */
  headActive: boolean | null;
  frames: number;
}

declare global {
  interface Window {
    __aether?: AetherTestHook;
  }
}

export const testHookEnabled = import.meta.env.VITE_E2E === '1';

export function publishTestState(patch: Partial<AetherTestHook>): void {
  if (!testHookEnabled || typeof window === 'undefined') return;
  window.__aether = {
    hall: '3d',
    agents: [],
    camera: null,
    floor: null,
    quality: 'high',
    orbs: 0,
    headActive: null,
    frames: 0,
    ...window.__aether,
    ...patch,
  };
}
