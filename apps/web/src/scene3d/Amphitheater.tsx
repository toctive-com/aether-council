import { useMemo } from 'react';
import * as THREE from 'three';
import { tierSizes } from './layout';
import { SCENE } from './palette';
import { DAIS_RADIUS, INNER_RADIUS, rowHeight, type WorldSeat } from './world';

const ARC_HALF = THREE.MathUtils.degToRad(112); // a little wider than the 200° seat span
const ROW_DEPTH = 2.2;

/** Annular sector across the far side of the dais, in shape space (x, -z). */
function rowShape(radius: number): THREE.Shape {
  const inner = radius - ROW_DEPTH / 2;
  const outer = radius + ROW_DEPTH / 2;
  const start = -Math.PI / 2 - ARC_HALF;
  const end = -Math.PI / 2 + ARC_HALF;
  const steps = 64;
  const shape = new THREE.Shape();
  for (let i = 0; i <= steps; i += 1) {
    const a = start + ((end - start) * i) / steps;
    if (i === 0) shape.moveTo(Math.cos(a) * outer, -Math.sin(a) * outer);
    else shape.lineTo(Math.cos(a) * outer, -Math.sin(a) * outer);
  }
  for (let i = steps; i >= 0; i -= 1) {
    const a = start + ((end - start) * i) / steps;
    shape.lineTo(Math.cos(a) * inner, -Math.sin(a) * inner);
  }
  return shape;
}

/**
 * The chamber: floor with concentric and radial inlay, stepped rows under the seats, and a
 * colonnade with a curved back wall framing the council.
 */
export function Amphitheater({ seats }: { seats: readonly WorldSeat[] }) {
  const rows = tierSizes(seats.length).length;
  const outerRadius = INNER_RADIUS * (1 + Math.max(0, rows - 1) * 0.42) + ROW_DEPTH;
  const floorRadius = outerRadius + 7;

  const shapes = useMemo(
    () => Array.from({ length: rows }, (_, k) => rowShape(INNER_RADIUS * (1 + k * 0.42))),
    [rows],
  );

  const radial = useMemo(() => {
    const points: number[] = [];
    for (const s of seats) {
      const len = Math.hypot(s.position[0], s.position[2]);
      const ux = s.position[0] / len;
      const uz = s.position[2] / len;
      points.push(
        ux * (DAIS_RADIUS + 0.4),
        0.012,
        uz * (DAIS_RADIUS + 0.4),
        ux * (len - 0.9),
        0.012,
        uz * (len - 0.9),
      );
    }
    return new Float32Array(points);
  }, [seats]);

  const columns = useMemo(() => {
    const count = Math.max(12, Math.round(outerRadius * 1.1));
    const r = outerRadius + 3.5;
    return Array.from({ length: count }, (_, i) => {
      const a = -Math.PI / 2 - ARC_HALF - 0.15 + (2 * (ARC_HALF + 0.15) * i) / (count - 1);
      return [Math.cos(a) * r, Math.sin(a) * r] as const;
    });
  }, [outerRadius]);

  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <circleGeometry args={[floorRadius, 96]} />
        <meshStandardMaterial color={SCENE.floor} roughness={0.92} metalness={0.05} />
      </mesh>
      {[DAIS_RADIUS + 1.2, DAIS_RADIUS + 2.6, outerRadius + 1.4, floorRadius - 1].map((r) => (
        <mesh key={r} rotation-x={-Math.PI / 2} position-y={0.01}>
          <ringGeometry args={[r - 0.02, r + 0.02, 128]} />
          <meshBasicMaterial color={SCENE.inlay} transparent opacity={0.35} />
        </mesh>
      ))}
      <lineSegments>
        <bufferGeometry key={radial.length}>
          <bufferAttribute attach="attributes-position" args={[radial, 3]} />
        </bufferGeometry>
        <lineBasicMaterial
          color={SCENE.inlay}
          transparent
          opacity={seats.length > 16 ? 0.12 : 0.28}
        />
      </lineSegments>

      {shapes.map((shape, k) => (
        // Rotating the mesh maps shape space (x, y) to the floor (x, -z); extrusion becomes height.
        <mesh key={k} rotation-x={-Math.PI / 2} receiveShadow castShadow>
          <extrudeGeometry
            args={[shape, { depth: rowHeight(k), bevelEnabled: false, curveSegments: 1 }]}
          />
          <meshStandardMaterial color={SCENE.tier} roughness={0.8} metalness={0.15} />
        </mesh>
      ))}
      {shapes.map((_, k) => (
        <mesh key={`edge-${k}`} rotation-x={-Math.PI / 2} position-y={rowHeight(k) + 0.005}>
          <ringGeometry
            args={[
              INNER_RADIUS * (1 + k * 0.42) - ROW_DEPTH / 2,
              INNER_RADIUS * (1 + k * 0.42) - ROW_DEPTH / 2 + 0.05,
              96,
              1,
              Math.PI / 2 - ARC_HALF,
              ARC_HALF * 2,
            ]}
          />
          <meshBasicMaterial color={SCENE.accent} transparent opacity={0.28} />
        </mesh>
      ))}

      {columns.map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          <mesh position-y={4.5} castShadow>
            <cylinderGeometry args={[0.32, 0.4, 9, 16]} />
            <meshStandardMaterial color={SCENE.column} roughness={0.6} metalness={0.25} />
          </mesh>
          <mesh position-y={9.1}>
            <boxGeometry args={[1, 0.25, 1]} />
            <meshStandardMaterial color={SCENE.column} roughness={0.6} />
          </mesh>
        </group>
      ))}
      <mesh position-y={5}>
        {/* Cylinder angles start at +z (the user's side); the wall wraps the far side, centred on π. */}
        <cylinderGeometry
          args={[
            outerRadius + 5,
            outerRadius + 5,
            10,
            96,
            1,
            true,
            Math.PI - ARC_HALF - 0.2,
            (ARC_HALF + 0.2) * 2,
          ]}
        />
        <meshStandardMaterial color="#0b0f1a" side={THREE.BackSide} roughness={0.95} />
      </mesh>
    </group>
  );
}
