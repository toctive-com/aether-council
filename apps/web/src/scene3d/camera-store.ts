import { create } from 'zustand';
import type { CameraPreset } from './world';

export interface CameraState {
  /** True while the 3D hall is mounted (presets mean nothing in the 2D view). */
  active: boolean;
  /** Last requested preset; `nonce` changes on every request so repeats re-run. */
  request: { preset: CameraPreset; nonce: number } | null;
  setActive: (active: boolean) => void;
  goTo: (preset: CameraPreset) => void;
}

/** Camera preset requests from the HUD to the 3D rig. User drags always win until the next request. */
export const useCameraStore = create<CameraState>()((set) => ({
  active: false,
  request: null,
  setActive: (active) => set({ active }),
  goTo: (preset) => set((s) => ({ request: { preset, nonce: (s.request?.nonce ?? 0) + 1 } })),
}));
