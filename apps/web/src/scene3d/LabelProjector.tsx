import { useFrame } from '@react-three/fiber';
import type { RefObject } from 'react';
import * as THREE from 'three';
import { declutterLabels, type LabelBox } from './label-layout';
import type { LabelRegistry } from './label-registry';

const scratch = new THREE.Vector3();
/** Labels whose id starts with this float over the scene (tooltips) and are never lifted. */
const OVERLAY_PREFIX = 'tip:';

/**
 * Place inside the Canvas: positions every registered label over its 3D anchor each frame,
 * lifting nameplates that would overlap their neighbours so every name stays readable.
 */
export function LabelProjector({ registry }: { registry: RefObject<LabelRegistry> }) {
  useFrame(({ camera, size }) => {
    /* Writing label styles straight onto DOM nodes every frame, outside React rendering, is
       this component's purpose; the compiler's immutability rule cannot model that. */
    /* eslint-disable react-hooks/immutability */
    const { anchors, elements } = registry.current;
    const boxes: (LabelBox & { el: HTMLElement })[] = [];
    for (const [id, el] of elements) {
      const anchor = anchors.get(id);
      if (!anchor) continue;
      scratch.copy(anchor).project(camera);
      const visible = scratch.z < 1 && Math.abs(scratch.x) < 1.2 && Math.abs(scratch.y) < 1.2;
      el.style.visibility = visible ? 'visible' : 'hidden';
      if (!visible) continue;
      const x = ((scratch.x + 1) / 2) * size.width;
      const y = ((1 - scratch.y) / 2) * size.height;
      if (id.startsWith(OVERLAY_PREFIX)) place(el, x, y);
      else boxes.push({ id, x, y, w: el.offsetWidth, h: el.offsetHeight, el });
    }
    const lifted = declutterLabels(boxes);
    for (const b of boxes) place(b.el, b.x, lifted.get(b.id) ?? b.y);
    /* eslint-enable react-hooks/immutability */
  });
  return null;
}

function place(el: HTMLElement, x: number, y: number) {
  el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
}
