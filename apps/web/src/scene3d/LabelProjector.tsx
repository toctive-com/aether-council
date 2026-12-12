import { useFrame } from '@react-three/fiber';
import type { RefObject } from 'react';
import * as THREE from 'three';
import type { LabelRegistry } from './label-registry';

const scratch = new THREE.Vector3();

/** Place inside the Canvas: positions every registered label over its 3D anchor each frame. */
export function LabelProjector({ registry }: { registry: RefObject<LabelRegistry> }) {
  useFrame(({ camera, size }) => {
    /* Writing label styles straight onto DOM nodes every frame, outside React rendering, is
       this component's purpose; the compiler's immutability rule cannot model that. */
    /* eslint-disable react-hooks/immutability */
    const { anchors, elements } = registry.current;
    for (const [id, el] of elements) {
      const anchor = anchors.get(id);
      if (!anchor) continue;
      scratch.copy(anchor).project(camera);
      const visible = scratch.z < 1 && Math.abs(scratch.x) < 1.2 && Math.abs(scratch.y) < 1.2;
      el.style.visibility = visible ? 'visible' : 'hidden';
      if (!visible) continue;
      const x = ((scratch.x + 1) / 2) * size.width;
      const y = ((1 - scratch.y) / 2) * size.height;
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    }
    /* eslint-enable react-hooks/immutability */
  });
  return null;
}
