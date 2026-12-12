import type { AgentStatus, CouncilAgent } from '@aether/shared';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import type * as THREE from 'three';
import { AgentTotem } from './AgentTotem';
import { HEAD_HEIGHT, approachAngle, yawToward } from './motion';
import { SCENE, STATUS_COLOR, prefersReducedMotion } from './palette';
import type { Vec3, WorldSeat } from './world';

export interface PodiumProps {
  agent: CouncilAgent;
  seat: WorldSeat;
  status: AgentStatus;
  selected: boolean;
  hovered: boolean;
  /** Where to look: the speaker (listeners turn toward them), else null to face the dais. */
  lookAt: Vec3 | null;
  onSelect: (agentId: string) => void;
  onHover: (agentId: string | null) => void;
}

/** One council station: podium, sculpted figure, status ring and selection ring. Labels are a DOM overlay (labels.tsx). */
export function Podium(props: PodiumProps) {
  const { agent, seat, status, selected, hovered } = props;
  const ring = useRef<THREE.Mesh>(null);
  const figure = useRef<THREE.Group>(null);
  const badge = useRef<THREE.Mesh>(null);
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const statusColor = STATUS_COLOR[status];
  const glow =
    status === 'speaking' ? 1 : selected || hovered ? 0.55 : status === 'listening' ? 0.12 : 0.25;

  // The station is already rotated to face the dais; listeners add a turn toward the speaker.
  const lookYaw = props.lookAt ? yawToward(seat.position, props.lookAt) - seat.facing : 0;

  useFrame((state, delta) => {
    if (figure.current) {
      figure.current.rotation.y = reduced
        ? lookYaw
        : approachAngle(figure.current.rotation.y, lookYaw, delta * 3);
    }
    if (badge.current) {
      badge.current.position.y =
        HEAD_HEIGHT + 0.65 + (reduced ? 0 : Math.sin(state.clock.elapsedTime * 3) * 0.08);
      badge.current.rotation.y += reduced ? 0 : delta * 2;
    }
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
      <group ref={figure}>
        <AgentTotem shape={agent.avatar.shape} color={agent.color} glow={glow} />
      </group>
      {status === 'flagged' && (
        // Raised hand: an amber marker bobbing above the figure.
        <mesh ref={badge} position-y={HEAD_HEIGHT + 0.65}>
          <octahedronGeometry args={[0.18, 0]} />
          <meshStandardMaterial
            color={STATUS_COLOR.flagged}
            emissive={STATUS_COLOR.flagged}
            emissiveIntensity={1.2}
          />
        </mesh>
      )}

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
