import type { AgentStatus } from '@aether/shared';
import { PerformanceMonitor } from '@react-three/drei';
import { Canvas, useFrame } from '@react-three/fiber';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { Hall2DProps } from '../ui/hall/Hall2D';
import { HEAD_COLOR, describeHead, describeSeat, idleHallAgent } from '../ui/hall/hall-state';
import { Amphitheater } from './Amphitheater';
import { CameraRig } from './CameraRig';
import { useCameraStore } from './camera-store';
import { Dais } from './Dais';
import { HeadCrown } from './HeadCrown';
import { labelRef, useLabelRegistry } from './label-registry';
import { LabelProjector } from './LabelProjector';
import { ARC_MAX } from './layout';
import { SCENE } from './palette';
import { Podium } from './Podium';
import { QUALITY, initialTier, tierForFactor, type QualityTier } from './motion';
import { SpeakerSpotlight } from './SpeakerSpotlight';
import { SubAgentSwarm, type SwarmMember } from './SubAgentSwarm';
import { publishTestState, testHookEnabled } from './test-hook';
import { worldExtent, worldSeats, type CameraPose } from './world';

export interface Hall3DProps extends Hall2DProps {
  /** Called when the WebGL context is lost, so the stage can fall back to the 2D hall. */
  onContextLost: () => void;
}

/** The 3D council chamber. Loaded lazily, client-only; the 2D hall covers SSR and fallbacks. */
export default function Hall3D(props: Hall3DProps) {
  const {
    council,
    agents,
    mode,
    phase,
    activeSpeakerId,
    spotlightAgentId,
    selectedAgentId,
    onSelectAgent,
    head,
    className = '',
  } = props;
  const seats = useMemo(() => worldSeats(council.agents.length), [council.agents.length]);
  const extent = worldExtent(seats);
  const [hovered, setHovered] = useState<string | null>(null);
  const setActive = useCameraStore((s) => s.setActive);
  const showNames = council.agents.length <= ARC_MAX;
  const labels = useLabelRegistry();
  const contextLost = useContextLossListener(props.onContextLost);
  const [quality, setQuality] = useState<QualityTier>(() =>
    initialTier(
      {
        cores: typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency,
        mobile: typeof navigator !== 'undefined' && /Mobi|Android/i.test(navigator.userAgent),
      },
      typeof window === 'undefined'
        ? null
        : new URLSearchParams(window.location.search).get('quality'),
    ),
  );
  const qualityLocked =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('quality');
  const tier = QUALITY[quality];

  // Who holds the floor: the speaker, else the member in the spotlight discussion.
  const floorId = activeSpeakerId ?? spotlightAgentId;
  const floorIndex = council.agents.findIndex((a) => a.id === floorId);
  const floorSeat = floorIndex >= 0 ? seats[floorIndex]! : null;
  const speakerIndex = council.agents.findIndex((a) => a.id === activeSpeakerId);
  const speakerHead = speakerIndex >= 0 ? seats[speakerIndex]!.position : null;

  const swarm = useMemo<SwarmMember[]>(
    () =>
      council.agents.map((agent, i) => ({
        agent,
        seat: seats[i]!,
        seatIndex: i,
        subAgents: (agents[agent.id] ?? idleHallAgent(agent)).subAgents,
      })),
    [council.agents, seats, agents],
  );

  // Label anchors: above each figure (nameplate) and higher still (tooltip).
  useEffect(() => {
    const { anchors } = labels.current;
    anchors.clear();
    seats.forEach((seat, i) => {
      const id = council.agents[i]?.id;
      if (!id) return;
      anchors.set(
        id,
        new THREE.Vector3(seat.position[0], seat.position[1] + 2.45, seat.position[2]),
      );
      anchors.set(
        `tip:${id}`,
        new THREE.Vector3(seat.position[0], seat.position[1] + 3.1, seat.position[2]),
      );
    });
    anchors.set(HEAD_LABEL, new THREE.Vector3(0, HEAD_CROWN_Y + 0.75, 0));
  }, [labels, seats, council.agents]);

  useEffect(() => {
    setActive(true);
    return () => setActive(false);
  }, [setActive]);

  const stateOf = useCallback(
    (index: number) => {
      const agent = council.agents[index]!;
      return agents[agent.id] ?? idleHallAgent(agent);
    },
    [agents, council.agents],
  );

  const focusIndex = council.agents.findIndex(
    (a) => a.id === (selectedAgentId ?? activeSpeakerId ?? spotlightAgentId),
  );
  const focus = focusIndex >= 0 ? seats[focusIndex]! : null;

  const headActive = head ? head.active : null;
  useEffect(() => {
    if (!testHookEnabled) return;
    publishTestState({
      hall: '3d',
      agents: council.agents.map((a, i) => ({
        id: a.id,
        status: stateOf(i).status,
        selected: a.id === selectedAgentId,
      })),
      floor: floorId ?? null,
      quality,
      orbs: swarm.reduce((n, m) => n + m.subAgents.length, 0),
      headActive,
    });
  }, [council.agents, stateOf, selectedAgentId, floorId, quality, swarm, headActive]);

  const onPose = useCallback((pose: CameraPose & { preset: string }) => {
    publishTestState({
      camera: { preset: pose.preset, position: pose.position, target: pose.target },
    });
  }, []);

  return (
    <div
      data-testid="hall-3d"
      data-mode={mode}
      data-phase={phase ?? 'preview'}
      className={`relative aspect-[4/3] max-h-[78dvh] w-full overflow-hidden sm:aspect-[16/10] ${className}`}
    >
      <Canvas
        shadows={tier.shadows ? 'percentage' : false}
        dpr={tier.dpr}
        camera={{ fov: 42, near: 0.1, far: 400, position: [0, 18, 26] }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        onCreated={({ gl }) => contextLost.watch(gl.domElement)}
        onPointerMissed={() => selectedAgentId && onSelectAgent(null)}
        aria-hidden
      >
        <color attach="background" args={[SCENE.background]} />
        <fog attach="fog" args={[SCENE.background, extent * 1.4 + 10, extent * 4 + 30]} />
        <hemisphereLight args={['#9aa3ff', '#0a0d16', 0.9]} />
        <ambientLight intensity={0.25} />
        <directionalLight
          position={[extent * 0.4, 18 + extent * 0.4, 14 + extent * 0.6]}
          intensity={2.2}
          castShadow={tier.shadows}
          shadow-mapSize={[2048, 2048]}
          shadow-camera-left={-extent - 6}
          shadow-camera-right={extent + 6}
          shadow-camera-top={extent + 6}
          shadow-camera-bottom={-extent - 6}
          shadow-camera-far={120}
          shadow-bias={-0.0004}
        />
        <pointLight
          position={[0, 9, -extent - 3]}
          color="#7c86ff"
          intensity={60}
          distance={extent * 3}
          decay={2}
        />
        <pointLight
          position={[-extent, 6, 4]}
          color="#56c2f0"
          intensity={18}
          distance={extent * 2.5}
          decay={2}
        />

        <Amphitheater seats={seats} />
        <Dais mode={mode} phase={phase} />
        {head && <HeadCrown active={head.active} y={HEAD_CROWN_Y} />}
        {council.agents.map((agent, i) => {
          const state = stateOf(i);
          return (
            <Podium
              key={agent.id}
              agent={agent}
              seat={seats[i]!}
              status={state.status}
              selected={agent.id === selectedAgentId}
              hovered={agent.id === hovered}
              lookAt={state.status === 'listening' && speakerHead ? speakerHead : null}
              onSelect={(id) => onSelectAgent(id === selectedAgentId ? null : id)}
              onHover={setHovered}
            />
          );
        })}
        <SubAgentSwarm members={swarm} />
        {floorSeat && <SpeakerSpotlight seat={floorSeat} speaking={activeSpeakerId !== null} />}
        <CameraRig seats={seats} focus={focus} onPose={onPose} />
        {!qualityLocked && (
          <PerformanceMonitor
            onChange={({ factor }) => setQuality(tierForFactor(factor))}
            flipflops={3}
            onFallback={() => setQuality('low')}
          />
        )}
        {tier.bloom && (
          <EffectComposer multisampling={0}>
            <Bloom intensity={0.6} luminanceThreshold={0.82} luminanceSmoothing={0.2} mipmapBlur />
          </EffectComposer>
        )}
        <LabelProjector registry={labels} />
        {testHookEnabled && <FrameCounter />}
      </Canvas>

      {/* Nameplates and the hover/focus tooltip, positioned each frame by LabelProjector. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        {council.agents.map((agent, i) => {
          const state = stateOf(i);
          const visible =
            showNames ||
            agent.id === selectedAgentId ||
            agent.id === hovered ||
            state.status === 'speaking' ||
            state.status === 'flagged';
          if (!visible) return null;
          return (
            <div
              key={agent.id}
              ref={labelRef(labels, agent.id)}
              data-testid="nameplate"
              className={`absolute top-0 left-0 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-ink shadow-lg backdrop-blur ${
                agent.id === selectedAgentId
                  ? 'border-accent-strong bg-panel-solid/90'
                  : 'border-line bg-panel-solid/75'
              }`}
              style={{ visibility: 'hidden' }}
            >
              <span
                className="mr-1.5 inline-block size-2 rounded-full align-middle"
                style={{ background: agent.color }}
              />
              {agent.name}
              {state.status === 'flagged' && <span className="ml-1.5 text-status-flagged">✋</span>}
            </div>
          );
        })}
        {head && (showNames || head.active) && (
          <div
            ref={labelRef(labels, HEAD_LABEL)}
            data-testid="head-nameplate"
            className="absolute top-0 left-0 rounded-full border bg-panel-solid/80 px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap shadow-lg backdrop-blur"
            style={{
              visibility: 'hidden',
              color: HEAD_COLOR,
              borderColor: head.active ? HEAD_COLOR : 'var(--color-line)',
            }}
          >
            <span aria-hidden className="mr-1">
              ♛
            </span>
            {head.name}
          </div>
        )}
        {hovered &&
          (() => {
            const index = council.agents.findIndex((a) => a.id === hovered);
            const agent = council.agents[index];
            if (!agent) return null;
            const state = stateOf(index);
            return (
              <div
                key={`tip:${agent.id}`}
                ref={labelRef(labels, `tip:${agent.id}`)}
                className="panel absolute top-0 left-0 w-64 p-3 text-xs"
                style={{ visibility: 'hidden' }}
              >
                <p className="font-display text-sm font-semibold text-ink">{agent.name}</p>
                <p className="text-muted">
                  {agent.roleTitle} · {STATUS_TEXT[state.status]}
                </p>
                <p className="mt-1.5 text-ink">{agent.scope.summary}</p>
                <p className="mt-1.5 text-faint">
                  {state.subAgents.length} private sub-agents
                  {state.subAgents.some((s) => s.status === 'working') ? ' · consulting now' : ''}
                </p>
                {state.pendingPing && (
                  <p className="mt-1.5 text-status-flagged">✋ {state.pendingPing.reasonInScope}</p>
                )}
              </div>
            );
          })()}
      </div>

      {/* Accessible mirror of the scene: the Head (not a control: it has its own panel), then
          keyboard and screen-reader access to every member. */}
      {head && (
        <p
          role="img"
          aria-label={describeHead(head)}
          data-testid="hall-head"
          data-active={head.active ? 'true' : 'false'}
          className="sr-only"
        />
      )}
      <ul aria-label="Council members" className="sr-only">
        {council.agents.map((agent, i) => {
          const state = stateOf(i);
          return (
            <li key={agent.id}>
              <button
                type="button"
                data-agent-id={agent.id}
                data-status={state.status}
                aria-pressed={agent.id === selectedAgentId}
                onClick={() => onSelectAgent(agent.id === selectedAgentId ? null : agent.id)}
                onFocus={() => setHovered(agent.id)}
                onBlur={() => setHovered(null)}
              >
                {describeSeat(agent, state)}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Height of the Head's crown: above the topic core (y 2.5) and the speaker beams' arcs. */
const HEAD_CROWN_Y = 4.3;
/** Label-registry key of the Head's nameplate; agent ids are slugs, so it cannot collide. */
const HEAD_LABEL = '@head';

const STATUS_TEXT: Record<AgentStatus, string> = {
  idle: 'Idle',
  consulting: 'Consulting sub-agents',
  speaking: 'Speaking',
  listening: 'Listening',
  flagged: 'Hand raised',
};

/** Counts rendered frames for E2E ("the scene is actually drawing"). */
function FrameCounter() {
  useFrame(() => {
    if (window.__aether) window.__aether.frames += 1;
  });
  return null;
}

/**
 * Reports a lost WebGL context, but only while the hall is mounted. Unmounting the canvas
 * (e.g. switching to the 2D hall) makes R3F release the context on purpose with
 * `forceContextLoss()`, which fires the same event; that must not count as a failure.
 * The listener goes in a layout effect: Hall3D's layout cleanup runs before the Canvas
 * child's, so it is detached before R3F disposes the renderer.
 */
function useContextLossListener(onContextLost: () => void) {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const latest = useRef(onContextLost);
  useLayoutEffect(() => {
    latest.current = onContextLost;
  });
  useLayoutEffect(() => {
    if (!canvas) return;
    const onLost = (event: Event) => {
      event.preventDefault();
      latest.current();
    };
    canvas.addEventListener('webglcontextlost', onLost);
    return () => canvas.removeEventListener('webglcontextlost', onLost);
  }, [canvas]);
  return { watch: setCanvas };
}
