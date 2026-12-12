import { Link, createFileRoute } from '@tanstack/react-router';
import { listSessions } from '../net/api';
import { ExportLinks } from '../ui/export/ExportMenu';
import { AppHeader } from '../ui/header/AppHeader';
import { ServerStatus } from '../ui/header/ServerStatus';
import { MODE_LABEL } from '../ui/labels';

export const Route = createFileRoute('/sessions/')({
  loader: () => listSessions(),
  head: () => ({ meta: [{ title: 'Sessions · AetherCouncil' }] }),
  component: SessionsPage,
});

const STATUS: Record<string, { label: string; className: string }> = {
  live: { label: 'Live', className: 'text-success' },
  interrupted: { label: 'Interrupted', className: 'text-status-flagged' },
  ended: { label: 'Ended', className: 'text-faint' },
};

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Recent sessions: open a live one, replay any of them, or download it. */
function SessionsPage() {
  const sessions = Route.useLoaderData();
  return (
    <>
      <AppHeader right={<ServerStatus />} />
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-3 px-1">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-2xl font-semibold text-ink">Sessions</h1>
            <p className="max-w-prose text-sm text-muted">
              Every session is stored as its full event log, so any of them can be replayed exactly
              as it happened, or downloaded as JSON, Markdown or a self-contained HTML transcript.
            </p>
          </div>
          <Link
            to="/replay"
            className="rounded-lg border border-line px-4 py-2 text-sm text-ink hover:border-line-strong"
          >
            Replay an archive file
          </Link>
        </div>

        {sessions.length === 0 ? (
          <p className="panel px-4 py-6 text-center text-sm text-muted">
            No sessions yet.{' '}
            <Link to="/" className="text-accent hover:underline">
              Convene a council
            </Link>{' '}
            to start one.
          </p>
        ) : (
          <ul className="flex flex-col gap-2" aria-label="Recent sessions">
            {sessions.map((s) => {
              const status =
                STATUS[s.live ? 'live' : s.status === 'interrupted' ? 'interrupted' : 'ended']!;
              return (
                <li
                  key={s.id}
                  data-testid="session-item"
                  data-session-id={s.id}
                  className="panel flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
                >
                  <div className="min-w-0 flex-1 basis-80">
                    <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-faint">
                      <span className="font-semibold text-muted">{s.councilName}</span>
                      <span>{MODE_LABEL[s.mode]}</span>
                      <time dateTime={s.createdAt}>{dateFormat.format(new Date(s.createdAt))}</time>
                      <span className={status.className}>{status.label}</span>
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-sm text-ink">{s.prompt}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Link
                      to="/sessions/$sessionId"
                      params={{ sessionId: s.id }}
                      className="rounded-md border border-line px-2.5 py-1 text-ink hover:border-line-strong"
                    >
                      Open
                    </Link>
                    <Link
                      to="/sessions/$sessionId/replay"
                      params={{ sessionId: s.id }}
                      className="rounded-md bg-accent-strong px-2.5 py-1 font-semibold text-hall"
                    >
                      Replay
                    </Link>
                    <ExportLinks sessionId={s.id} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </>
  );
}
