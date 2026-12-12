import type { CouncilAgent, Severity, SubAgentView } from '@aether/shared';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { HEAD_HEIGHT, arcPoint, orbPosition } from './motion';
import { STATUS_COLOR, prefersReducedMotion } from './palette';
import type { Vec3, WorldSeat } from './world';

const IDLE = new THREE.Color('#3a4260');
const WORKING = new THREE.Color(STATUS_COLOR.consulting);
const SEVERITY: Record<Severity, THREE.Color> = {
  info: new THREE.Color('#8b93c9'),
  notable: new THREE.Color('#f5c451'),
  critical: new THREE.Color('#ff6b6b'),
};
/** How long a finished sub-agent's report travels back to its member. */
const RETURN_SECONDS = 1.2;

export interface SwarmMember {
  agent: CouncilAgent;
  seat: WorldSeat;
  seatIndex: number;
  subAgents: readonly SubAgentView[];
}

interface Slot {
  member: number;
  orb: number;
  orbCount: number;
}

const matrix = new THREE.Matrix4();
const scale = new THREE.Vector3();
const position = new THREE.Vector3();
const quaternion = new THREE.Quaternion();
const color = new THREE.Color();

/**
 * Every member's private sub-agents as orbs orbiting its figure (one instanced draw call for
 * the whole council), plus data packets: outbound pulses while a sub-agent works, and a
 * return pulse when it reports back. Idle orbs are dim, working orbs glow and pulse in the
 * consulting colour, finished orbs take the member's colour with a severity tint.
 */
export function SubAgentSwarm({ members }: { members: readonly SwarmMember[] }) {
  const orbs = useRef<THREE.InstancedMesh>(null);
  const packets = useRef<THREE.InstancedMesh>(null);
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const slots = useMemo<Slot[]>(
    () =>
      members.flatMap((m, member) =>
        m.subAgents.map((_, orb) => ({ member, orb, orbCount: m.subAgents.length })),
      ),
    [members],
  );
  const memberColors = useMemo(() => members.map((m) => new THREE.Color(m.agent.color)), [members]);

  // Remember when each sub-agent finished, to send its report packet home.
  const finishedAt = useRef(new Map<string, number>());
  const lastStatus = useRef(new Map<string, SubAgentView['status']>());
  const clockRef = useRef(0);
  useEffect(() => {
    for (const m of members) {
      for (const sub of m.subAgents) {
        const key = `${m.agent.id}/${sub.id}`;
        const before = lastStatus.current.get(key);
        if (before === 'working' && sub.status === 'done')
          finishedAt.current.set(key, clockRef.current);
        lastStatus.current.set(key, sub.status);
      }
    }
  }, [members]);

  useFrame((state) => {
    const t = reduced ? 0 : state.clock.elapsedTime;
    clockRef.current = state.clock.elapsedTime;
    const orbMesh = orbs.current;
    const packetMesh = packets.current;
    if (!orbMesh || !packetMesh) return;

    let packetCount = 0;
    slots.forEach((slot, i) => {
      const m = members[slot.member]!;
      const sub = m.subAgents[slot.orb]!;
      const p = orbPosition(m.seat.position, m.seatIndex, slot.orb, slot.orbCount, t);
      const working = sub.status === 'working';
      const s = working ? 1 + Math.sin(t * 6 + i) * 0.18 : sub.status === 'done' ? 1 : 0.75;
      matrix.compose(position.set(...p), quaternion, scale.setScalar(s));
      orbMesh.setMatrixAt(i, matrix);
      if (working) color.copy(WORKING);
      else if (sub.status === 'done')
        color.copy(memberColors[slot.member]!).lerp(SEVERITY[sub.severity ?? 'info'], 0.35);
      else color.copy(IDLE);
      orbMesh.setColorAt(i, color);

      const head: Vec3 = [
        m.seat.position[0],
        m.seat.position[1] + HEAD_HEIGHT - 0.3,
        m.seat.position[2],
      ];
      const key = `${m.agent.id}/${sub.id}`;
      const finished = finishedAt.current.get(key);
      let u: number | null = null;
      let from = head;
      let to = p;
      if (working && !reduced) {
        u = (state.clock.elapsedTime * 0.9 + i * 0.37) % 1; // outbound: member -> sub-agent
      } else if (finished !== undefined && state.clock.elapsedTime - finished < RETURN_SECONDS) {
        u = (state.clock.elapsedTime - finished) / RETURN_SECONDS; // the report travels home
        from = p;
        to = head;
      }
      if (u !== null && packetCount < packetMesh.count) {
        const q = arcPoint(from, to, u, 0.6);
        matrix.compose(position.set(...q), quaternion, scale.setScalar(1));
        packetMesh.setMatrixAt(packetCount, matrix);
        packetMesh.setColorAt(packetCount, working ? WORKING : memberColors[slot.member]!);
        packetCount += 1;
      }
    });
    orbMesh.instanceMatrix.needsUpdate = true;
    if (orbMesh.instanceColor) orbMesh.instanceColor.needsUpdate = true;
    packetMesh.count = packetCount;
    packetMesh.instanceMatrix.needsUpdate = true;
    if (packetMesh.instanceColor) packetMesh.instanceColor.needsUpdate = true;
  });

  if (slots.length === 0) return null;
  return (
    <group>
      <instancedMesh
        key={`orbs-${slots.length}`}
        ref={orbs}
        args={[undefined, undefined, slots.length]}
        castShadow
      >
        <sphereGeometry args={[0.13, 16, 12]} />
        {/* No emissive term: it would wash every instance colour toward white under bloom. */}
        <meshStandardMaterial roughness={0.35} metalness={0.1} />
      </instancedMesh>
      <instancedMesh
        key={`packets-${slots.length}`}
        ref={packets}
        args={[undefined, undefined, slots.length]}
      >
        <icosahedronGeometry args={[0.06, 0]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
    </group>
  );
}
