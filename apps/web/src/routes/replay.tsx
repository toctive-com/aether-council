import { parseSessionArchive, type SessionArchive } from '@aether/shared';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { AppHeader } from '../ui/header/AppHeader';
import { ServerStatus } from '../ui/header/ServerStatus';
import { ReplayWorkspace } from '../ui/replay/ReplayWorkspace';

/** Replays a downloaded JSON archive locally; works even for sessions this server never saw. */
export const Route = createFileRoute('/replay')({
  head: () => ({ meta: [{ title: 'Replay an archive · AetherCouncil' }] }),
  component: ArchiveReplayPage,
});

function ArchiveReplayPage() {
  const id = useId();
  const [loaded, setLoaded] = useState<{ archive: SessionArchive; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = async (file: File) => {
    setError(null);
    try {
      setLoaded({ archive: parseSessionArchive(await file.text()), name: file.name });
    } catch (err) {
      setError(err instanceof Error ? err.message : `${file.name} could not be read.`);
    }
  };

  if (loaded) {
    return (
      <ReplayWorkspace
        key={loaded.name + loaded.archive.exportedAt}
        events={loaded.archive.events}
        source={loaded.name}
        actions={
          <button
            type="button"
            onClick={() => setLoaded(null)}
            className="rounded-full border border-line px-2.5 py-1 text-xs text-muted hover:text-ink"
          >
            Open another file
          </button>
        }
      />
    );
  }

  return (
    <>
      <AppHeader right={<ServerStatus />} />
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-3 sm:p-4">
        <div className="px-1">
          <Link to="/sessions" className="text-xs text-muted hover:text-ink">
            ← Sessions
          </Link>
          <h1 className="font-display text-2xl font-semibold text-ink">Replay an archive</h1>
          <p className="max-w-prose text-sm text-muted">
            Open a session’s JSON download to watch it again in the hall. The file is read in your
            browser and checked event by event; nothing is uploaded.
          </p>
        </div>
        <label
          htmlFor={`${id}-file`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const file = e.dataTransfer.files[0];
            if (file) void open(file);
          }}
          className="panel flex cursor-pointer flex-col items-center gap-2 border-dashed px-6 py-10 text-center"
        >
          <span className="text-sm text-ink">Drop a session .json here, or choose a file</span>
          <span className="text-xs text-faint">Format: aether-council-session, version 1</span>
          <input
            id={`${id}-file`}
            type="file"
            accept="application/json,.json"
            data-testid="archive-input"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void open(file);
              e.target.value = '';
            }}
          />
        </label>
        {error && (
          <p
            role="alert"
            className="panel px-4 py-3 text-sm text-danger"
            data-testid="archive-error"
          >
            {error}
          </p>
        )}
      </main>
    </>
  );
}
