import type { AgentStatus, CouncilAgent } from '@aether/shared';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import type * as THREE from 'three';
import { AgentTotem } from './AgentTotem';
import { SCENE, STATUS_COLOR, prefersReducedMotion } from './palette';
import type { WorldSeat } from './world';

export interface PodiumProps {
  agent: CouncilAgent;
  seat: WorldSeat;
  status: AgentStatus;
  selected: boolean;
  hovered: boolean;
  onSelect: (agentId: string) => void;
  onHover: (agentId: string | null) => void;
}

/** One council station: podium, sculpted figure, status ring and selection ring. Labels are a DOM overlay (labels.tsx). */
export function Podium(props: PodiumProps) {
  const { agent, seat, status, selected, hovered } = props;
  const ring = useRef<THREE.Mesh>(null);
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const statusColor = STATUS_COLOR[status];
  const glow =
    status === 'speaking' ? 1 : selected || hovered ? 0.55 : status === 'listening' ? 0.12 : 0.25;

  useFrame((state) => {
    const r = ring.current;
    if (!r || reduced) return;
    if (status === 'speaking') r.scale.setScalar(1 + Math.sin(state.clock.elapsedTime * 5) * 0.06);
    else r.scale.setScalar(1);
    if (status === 'consulting') r.rotation.z += 0.03;
  });

  const stop = (e: ThreeEvent<PointerEvent | MouseEvent>) => e.stopPropagation();

  return (
    <group
      position={seat.position}
      rotation-y={seat.facing}
      onClick={(e) => {
        stop(e);
        props.onSelect(agent.id);
      }}
      onPointerOver={(e) => {
        stop(e);
        props.onHover(agent.id);
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        props.onHover(null);
        document.body.style.cursor = '';
      }}
    >
      {/* podium */}
      <mesh position-y={0.45} castShadow receiveShadow>
        <cylinderGeometry args={[0.5, 0.62, 0.9, 24]} />
        <meshStandardMaterial color={SCENE.podium} roughness={0.5} metalness={0.45} />
      </mesh>
      <mesh position-y={0.88} rotation-x={Math.PI / 2}>
        <torusGeometry args={[0.5, 0.035, 8, 48]} />
        <meshStandardMaterial color={agent.color} emissive={agent.color} emissiveIntensity={0.8} />
      </mesh>
      <AgentTotem shape={agent.avatar.shape} color={agent.color} glow={glow} />

      {/* status ring on the floor around the podium */}
      <mesh ref={ring} rotation-x={-Math.PI / 2} position-y={0.03}>
        <ringGeometry
          args={[0.82, 0.92, 48, 1, 0, status === 'consulting' ? Math.PI * 1.5 : Math.PI * 2]}
        />
        <meshBasicMaterial
          color={statusColor}
          transparent
          opacity={status === 'idle' ? 0.35 : 0.9}
        />
      </mesh>
      {selected && (
        <mesh rotation-x={-Math.PI / 2} position-y={0.02}>
          <ringGeometry args={[1.02, 1.1, 48]} />
          <meshBasicMaterial color={SCENE.accent} />
        </mesh>
      )}
      {status === 'speaking' && (
        <pointLight
          position={[0, 2.6, 0.6]}
          color={statusColor}
          intensity={5}
          distance={5}
          decay={2}
        />
      )}
    </group>
  );
}
