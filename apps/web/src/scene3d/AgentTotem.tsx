import type { AvatarShape } from '@aether/shared';

/**
 * A sculpted figure per member: each avatar shape is a distinct silhouette, so councils stay
 * readable from across the hall even where colours are similar. Geometry and material are
 * declared in JSX, so React Three Fiber disposes them when the shape or colour changes.
 */
export function AgentTotem({
  shape,
  color,
  glow,
}: {
  shape: AvatarShape;
  color: string;
  glow: number;
}) {
  const lift = shape === 'orb' || shape === 'ring' || shape === 'lattice' ? 1.6 : 1.45;
  return (
    <mesh
      position-y={lift}
      rotation-y={shape === 'obelisk' ? Math.PI / 4 : 0}
      scale={shape === 'shard' ? [0.8, 1.55, 0.8] : 1}
      castShadow
    >
      <TotemGeometry shape={shape} />
      <meshPhysicalMaterial
        color={color}
        emissive={color}
        emissiveIntensity={0.2 + glow * 0.9}
        roughness={0.32}
        metalness={0.35}
        clearcoat={0.6}
        clearcoatRoughness={0.3}
      />
    </mesh>
  );
}

function TotemGeometry({ shape }: { shape: AvatarShape }) {
  switch (shape) {
    case 'obelisk':
      return <cylinderGeometry args={[0.12, 0.34, 1.25, 4, 1]} />;
    case 'orb':
      return <sphereGeometry args={[0.42, 32, 20]} />;
    case 'prism':
      return <cylinderGeometry args={[0.4, 0.4, 1.05, 3, 1]} />;
    case 'helix':
      return <torusKnotGeometry args={[0.28, 0.08, 96, 12, 2, 3]} />;
    case 'crown':
      return <cylinderGeometry args={[0.42, 0.3, 0.7, 8, 1]} />;
    case 'shard':
      return <octahedronGeometry args={[0.42, 0]} />;
    case 'ring':
      return <torusGeometry args={[0.36, 0.1, 16, 48]} />;
    case 'lattice':
      return <dodecahedronGeometry args={[0.44, 0]} />;
  }
}
