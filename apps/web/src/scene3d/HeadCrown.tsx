import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import type * as THREE from 'three';
import { HEAD_COLOR } from '../ui/hall/hall-state';
import { prefersReducedMotion } from './palette';

const RING_RADIUS = 0.78;
const TUBE = 0.06;
const SPIRES = 8;
const IDLE_GLOW = 0.15;
const ACTIVE_GLOW = 0.95;
/**
 * Gold light the crown casts on the table while the Head works. Always mounted (at zero when
 * idle) so toggling it does not change the scene's light count and recompile every shader.
 */
const LIGHT = 4;

/** Spires standing on the ring's tube, alternating tall and short. */
const SPIRE_LAYOUT = Array.from({ length: SPIRES }, (_, i) => {
  const a = (i * 2 * Math.PI) / SPIRES;
  const height = i % 2 === 0 ? 0.34 : 0.22;
  return {
    key: i,
    height,
    position: [Math.cos(a) * RING_RADIUS, TUBE + height / 2, Math.sin(a) * RING_RADIUS] as const,
  };
});

/**
 * The Head of Council presiding over the dais: a gold crown (a ring of spires around a small
 * gem) floating above the topic core at height `y`. It is not a member, so it has no podium,
 * totem or status ring. While the Head works it lights up, turns and pulses; under reduced
 * motion it is lit but still. Frames mutate the existing materials in place and allocate
 * nothing.
 */
export function HeadCrown({ active, y }: { active: boolean; y: number }) {
  const group = useRef<THREE.Group>(null);
  const light = useRef<THREE.PointLight>(null);
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const glow = active ? ACTIVE_GLOW : IDLE_GLOW;

  useFrame((state, delta) => {
    const g = group.current;
    if (reduced || !g) return;
    g.rotation.y += delta * (active ? 0.45 : 0.08);
    if (!active) {
      g.scale.setScalar(1);
      return;
    }
    const wave = Math.sin(state.clock.elapsedTime * 2.2);
    g.scale.setScalar(1 + wave * 0.035);
    for (let i = 0; i < g.children.length; i += 1) {
      const material = (g.children[i] as THREE.Mesh).material as THREE.MeshStandardMaterial;
      material.emissiveIntensity = ACTIVE_GLOW + wave * 0.3;
    }
    if (light.current) light.current.intensity = LIGHT + wave * 1.2;
  });

  const material = (
    <meshStandardMaterial
      color={HEAD_COLOR}
      emissive={HEAD_COLOR}
      emissiveIntensity={glow}
      roughness={0.28}
      metalness={0.75}
    />
  );

  return (
    <group position-y={y}>
      <group ref={group}>
        <mesh rotation-x={Math.PI / 2} castShadow>
          <torusGeometry args={[RING_RADIUS, TUBE, 12, 64]} />
          {material}
        </mesh>
        {SPIRE_LAYOUT.map((s) => (
          <mesh key={s.key} position={s.position}>
            <coneGeometry args={[0.07, s.height, 6]} />
            {material}
          </mesh>
        ))}
        <mesh position-y={0.05}>
          <octahedronGeometry args={[0.2, 0]} />
          {material}
        </mesh>
      </group>
      <pointLight
        ref={light}
        position-y={0.2}
        color={HEAD_COLOR}
        intensity={active ? LIGHT : 0}
        distance={6}
        decay={2}
      />
    </group>
  );
}
