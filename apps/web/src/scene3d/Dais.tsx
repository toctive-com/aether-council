import type { SessionMode, SessionPhase } from '@aether/shared';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import type * as THREE from 'three';
import { SCENE, prefersReducedMotion } from './palette';
import { DAIS_RADIUS, MODE_CORE, PHASE_COLOR } from './world';

/** Central council dais with the holo-table and the topic core floating above it. */
export function Dais({ mode, phase }: { mode: SessionMode; phase: SessionPhase | null }) {
  const color = PHASE_COLOR[phase ?? 'preview'];
  return (
    <group>
      <mesh position-y={0.25} castShadow receiveShadow>
        <cylinderGeometry args={[DAIS_RADIUS, DAIS_RADIUS + 0.25, 0.5, 64]} />
        <meshStandardMaterial color={SCENE.podium} roughness={0.55} metalness={0.4} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.51}>
        <ringGeometry args={[DAIS_RADIUS - 0.18, DAIS_RADIUS - 0.1, 96]} />
        <meshBasicMaterial color={color} transparent opacity={0.6} />
      </mesh>
      {/* holo-table */}
      <mesh position-y={0.85}>
        <cylinderGeometry args={[1.9, 2.1, 0.12, 64]} />
        <meshStandardMaterial
          color="#141a2b"
          roughness={0.3}
          metalness={0.6}
          emissive={color}
          emissiveIntensity={0.08}
        />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.92}>
        <circleGeometry args={[1.8, 64]} />
        <meshBasicMaterial color={color} transparent opacity={0.12} />
      </mesh>
      <TopicCore
        kind={MODE_CORE[mode]}
        color={color}
        active={phase !== null && phase !== 'awaiting_user'}
      />
      <pointLight position={[0, 2.4, 0]} color={color} intensity={6} distance={9} decay={2} />
    </group>
  );
}

/**
 * The topic core's form follows the mode: faceted crystal for a problem, two opposed orbs for
 * a debate, a lattice for a goal plan. It turns and pulses while the council works.
 */
function TopicCore({
  kind,
  color,
  active,
}: {
  kind: 'facets' | 'duel' | 'lattice';
  color: string;
  active: boolean;
}) {
  const group = useRef<THREE.Group>(null);
  const reduced = useMemo(() => prefersReducedMotion(), []);

  useFrame((state, delta) => {
    if (!group.current || reduced) return;
    group.current.rotation.y += delta * (active ? 0.6 : 0.2);
    group.current.scale.setScalar(active ? 1 + Math.sin(state.clock.elapsedTime * 2.4) * 0.06 : 1);
  });

  const material = (
    <meshStandardMaterial
      color={color}
      emissive={color}
      emissiveIntensity={active ? 0.55 : 0.3}
      roughness={0.25}
      metalness={0.2}
      transparent
      opacity={0.92}
      flatShading
    />
  );

  return (
    <group ref={group} position-y={2.5}>
      {kind === 'facets' && (
        <mesh castShadow>
          <icosahedronGeometry args={[0.85, 0]} />
          {material}
        </mesh>
      )}
      {kind === 'duel' && (
        <>
          {[-0.55, 0.55].map((x) => (
            <mesh key={x} position-x={x}>
              <sphereGeometry args={[0.55, 32, 16]} />
              {material}
            </mesh>
          ))}
          <mesh>
            <boxGeometry args={[0.03, 1.5, 0.03]} />
            <meshBasicMaterial color={SCENE.ink} transparent opacity={0.5} />
          </mesh>
        </>
      )}
      {kind === 'lattice' &&
        [-0.55, 0, 0.55].flatMap((x) =>
          [-0.55, 0, 0.55].flatMap((y) =>
            [-0.55, 0, 0.55].map((z) => (
              <mesh key={`${x}${y}${z}`} position={[x, y, z]}>
                <octahedronGeometry args={[x === 0 && y === 0 && z === 0 ? 0.3 : 0.14, 0]} />
                {material}
              </mesh>
            )),
          ),
        )}
    </group>
  );
}
