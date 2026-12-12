import { Link, createFileRoute } from '@tanstack/react-router';
import { fetchSessionArchive, rethrowNotFound } from '../net/api';
import { AppHeader } from '../ui/header/AppHeader';
import { ReplayWorkspace } from '../ui/replay/ReplayWorkspace';

/** Replays a stored session from its event log. Client-only: the log can be large. */
export const Route = createFileRoute('/sessions/$sessionId_/replay')({
  ssr: false,
  loader: ({ params }) => fetchSessionArchive(params.sessionId).catch(rethrowNotFound),
  head: () => ({ meta: [{ title: 'Replay · AetherCouncil' }] }),
  pendingComponent: () => (
    <>
      <AppHeader />
      <main className="flex flex-1 items-center justify-center p-6">
        <p role="status" className="panel px-6 py-4 text-sm text-muted">
          Loading the session’s event log…
        </p>
      </main>
    </>
  ),
  component: ReplayPage,
});

function ReplayPage() {
  const archive = Route.useLoaderData();
  return (
    <ReplayWorkspace
      key={archive.session.id}
      events={archive.events}
      source={archive.session.councilName}
      actions={
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: archive.session.id }}
          className="rounded-full border border-line px-2.5 py-1 text-xs text-muted hover:text-ink"
        >
          Open session
        </Link>
      }
    />
  );
}
