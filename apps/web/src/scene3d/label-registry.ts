import { useRef, type RefObject } from 'react';
import type * as THREE from 'three';

/**
 * Screen-space labels for the 3D hall. One projector inside the Canvas maps each anchor to
 * the screen every frame and writes `transform` straight onto the label element, so labels
 * track the camera without React re-renders and stay cheap with 64 members. (Per-seat drei
 * `<Html>` mounts a React root per label; it was both heavier and unreliable here.)
 */
export interface LabelRegistry {
  anchors: Map<string, THREE.Vector3>;
  elements: Map<string, HTMLElement>;
}

/** Held in a ref: the projector mutates label styles every frame, outside React rendering. */
export function useLabelRegistry(): RefObject<LabelRegistry> {
  return useRef<LabelRegistry>({ anchors: new Map(), elements: new Map() });
}

/** Ref callback that registers a label element under `id` (and unregisters on unmount). */
export function labelRef(registry: RefObject<LabelRegistry>, id: string) {
  return (el: HTMLElement | null) => {
    if (el) registry.current.elements.set(id, el);
    else registry.current.elements.delete(id);
  };
}
