import { QuadraticBezierLine, SpotLight } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type ComponentRef } from 'react';
import * as THREE from 'three';
import { HEAD_HEIGHT } from './motion';
import { STATUS_COLOR, prefersReducedMotion } from './palette';
import type { WorldSeat } from './world';

const CORE: [number, number, number] = [0, 2.5, 0];

/**
 * Light on the member who has the floor: a volumetric cone from above and a beam arcing from
 * the topic core to their figure. A member in the spotlight discussion who is not currently
 * speaking gets a dimmer cone, so the user can see who they are talking to.
 */
export function SpeakerSpotlight({ seat, speaking }: { seat: WorldSeat; speaking: boolean }) {
  const target = useMemo(() => new THREE.Object3D(), []);
  const beam = useRef<ComponentRef<typeof QuadraticBezierLine>>(null);
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const [x, y, z] = seat.position;

  useEffect(() => {
    target.position.set(x, y + 0.5, z);
    target.updateMatrixWorld();
  }, [target, x, y, z]);

  useFrame((_, delta) => {
    if (beam.current && !reduced && speaking) beam.current.material.dashOffset -= delta * 1.5;
  });

  const color = speaking ? STATUS_COLOR.speaking : '#c4c9ff';
  return (
    <group>
      <primitive object={target} />
      <SpotLight
        position={[x * 0.92, y + 7.5, z * 0.92 + 0.6]}
        target={target}
        color={color}
        intensity={speaking ? 40 : 18}
        distance={14}
        angle={0.32}
        penumbra={0.6}
        attenuation={8}
        anglePower={4}
        opacity={speaking ? 0.55 : 0.25}
        volumetric
      />
      <QuadraticBezierLine
        ref={beam}
        start={CORE}
        end={[x, y + HEAD_HEIGHT - 0.2, z]}
        mid={[x / 2, Math.max(CORE[1], y + HEAD_HEIGHT) + 1.6, z / 2]}
        color={color}
        lineWidth={speaking ? 2 : 1.2}
        dashed
        dashSize={0.35}
        gapSize={0.2}
        transparent
        opacity={speaking ? 0.85 : 0.45}
        toneMapped={false}
      />
    </group>
  );
}
