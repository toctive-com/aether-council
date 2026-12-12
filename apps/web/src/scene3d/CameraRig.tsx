import { CameraControls } from '@react-three/drei';
import { useEffect, useRef } from 'react';
import { useCameraStore } from './camera-store';
import { prefersReducedMotion } from './palette';
import { cameraPose, type CameraPose, type WorldSeat } from './world';

export interface CameraRigProps {
  seats: readonly WorldSeat[];
  /** Seat the "focus" preset frames: the selected member, else the speaker. */
  focus: WorldSeat | null;
  onPose?: (pose: CameraPose & { preset: string }) => void;
}

/**
 * Orbit / pan / zoom (drei CameraControls) plus animated presets. Presets only move the
 * camera when requested; any drag in between is the user's and is never overridden.
 */
export function CameraRig({ seats, focus, onPose }: CameraRigProps) {
  const controls = useRef<CameraControls>(null);
  const request = useCameraStore((s) => s.request);
  const lastNonce = useRef<number | null>(null);
  const extent = seats.reduce((m, s) => Math.max(m, Math.hypot(s.position[0], s.position[2])), 7);

  // Initial framing (no animation), and re-frame when the council size changes.
  useEffect(() => {
    const pose = cameraPose('overview', seats, null);
    void controls.current?.setLookAt(...pose.position, ...pose.target, false);
    onPose?.({ ...pose, preset: 'overview' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on council size changes
  }, [seats.length]);

  useEffect(() => {
    if (!request || request.nonce === lastNonce.current || !controls.current) return;
    lastNonce.current = request.nonce;
    const pose = cameraPose(request.preset, seats, focus);
    void controls.current.setLookAt(...pose.position, ...pose.target, !prefersReducedMotion());
    onPose?.({ ...pose, preset: request.preset });
  }, [request, seats, focus, onPose]);

  return (
    <CameraControls
      ref={controls}
      makeDefault
      minDistance={3}
      maxDistance={extent * 4.5 + 10}
      minPolarAngle={0.15}
      maxPolarAngle={Math.PI / 2 - 0.06}
      smoothTime={0.6}
    />
  );
}
