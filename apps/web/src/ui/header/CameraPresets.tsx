import { useCameraStore } from '../../scene3d/camera-store';
import type { CameraPreset } from '../../scene3d/world';

const PRESETS: { preset: CameraPreset; label: string; title: string }[] = [
  { preset: 'overview', label: 'Overview', title: 'See the full hall' },
  { preset: 'focus', label: 'Focus', title: 'Frame the selected member (or the speaker)' },
  { preset: 'table', label: 'Table', title: 'Look at the central table' },
];

/** Camera presets for the 3D hall; hidden while the 2D hall is showing. */
export function CameraPresets({ canFocus }: { canFocus: boolean }) {
  const active = useCameraStore((s) => s.active);
  const goTo = useCameraStore((s) => s.goTo);
  if (!active) return null;
  return (
    <div
      role="group"
      aria-label="Camera"
      className="inline-flex items-center gap-0.5 rounded-lg border border-line bg-panel-solid/70 p-0.5"
    >
      {PRESETS.map(({ preset, label, title }) => (
        <button
          key={preset}
          type="button"
          title={title}
          disabled={preset === 'focus' && !canFocus}
          onClick={() => goTo(preset)}
          className="h-8 rounded-md px-2 text-xs font-medium text-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          {label}
        </button>
      ))}
      <button
        type="button"
        title="Return to the default view"
        onClick={() => goTo('overview')}
        className="h-8 rounded-md px-2 text-xs font-medium text-muted hover:text-ink"
      >
        Reset view
      </button>
    </div>
  );
}
