import { Suspense, lazy, useState, useSyncExternalStore } from 'react';
import { Hall2D, type Hall2DProps } from '../ui/hall/Hall2D';
import { SceneErrorBoundary } from './SceneErrorBoundary';
import { useWebGLSupport } from './webgl';

const Hall3D = lazy(() => import('./Hall3D'));

type ViewPreference = '3d' | '2d';
const STORAGE_KEY = 'aether:hall-view';
const listeners = new Set<() => void>();

function readPreference(): ViewPreference {
  try {
    return localStorage.getItem(STORAGE_KEY) === '2d' ? '2d' : '3d';
  } catch {
    return '3d';
  }
}

function writePreference(view: ViewPreference): void {
  try {
    localStorage.setItem(STORAGE_KEY, view);
  } catch {
    // storage unavailable (private mode): the choice lasts for this page only
  }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/**
 * Shows the 3D hall where WebGL works and the user has not chosen 2D; otherwise the 2D hall.
 * Server rendering and the first paint always use the 2D hall (WebGL support is unknown
 * until the browser runs), then the 3D scene loads lazily. A scene error or a lost GPU
 * context falls back to 2D for the rest of the page's life.
 */
export function HallStage(props: Hall2DProps) {
  const support = useWebGLSupport();
  const preference = useSyncExternalStore<ViewPreference>(subscribe, readPreference, () => '3d');
  const [failed, setFailed] = useState(false);

  const canUse3d = support === 'supported' && !failed;
  const show3d = canUse3d && preference === '3d';
  const fallback = <Hall2D {...props} />;

  return (
    <div className="relative">
      {show3d ? (
        <SceneErrorBoundary fallback={fallback} onError={() => setFailed(true)}>
          <Suspense fallback={fallback}>
            <Hall3D {...props} onContextLost={() => setFailed(true)} />
          </Suspense>
        </SceneErrorBoundary>
      ) : (
        fallback
      )}
      {canUse3d && (
        <div
          role="group"
          aria-label="Hall view"
          className="absolute top-3 right-3 z-10 inline-flex rounded-full border border-line bg-panel-solid/80 p-0.5 text-xs backdrop-blur"
        >
          {(['3d', '2d'] as const).map((view) => (
            <button
              key={view}
              type="button"
              aria-pressed={preference === view}
              onClick={() => writePreference(view)}
              className={`rounded-full px-2.5 py-1 font-medium ${preference === view ? 'bg-accent-soft text-ink' : 'text-muted hover:text-ink'}`}
            >
              {view.toUpperCase()}
            </button>
          ))}
        </div>
      )}
      {failed && (
        <p
          role="status"
          className="absolute bottom-3 left-3 z-10 rounded-md bg-panel-solid/80 px-2 py-1 text-xs text-muted"
        >
          3D view unavailable on this device; showing the 2D hall.
        </p>
      )}
    </div>
  );
}
