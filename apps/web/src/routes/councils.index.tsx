import { Link, createFileRoute, useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { useCurrentUser } from '../auth/auth';
import { ApiRequestError, cloneCouncil, listCouncils, type CouncilSummary } from '../net/api';
import { AppHeader } from '../ui/header/AppHeader';
import { ServerStatus } from '../ui/header/ServerStatus';

export const Route = createFileRoute('/councils/')({
  loader: () => listCouncils(),
  head: () => ({ meta: [{ title: 'Councils · AetherCouncil' }] }),
  component: CouncilsPage,
});

const BUTTON = 'rounded-lg border border-line px-3 py-1.5 text-ink hover:border-line-strong';

function CouncilsPage() {
  const councils = Route.useLoaderData();
  const user = useCurrentUser();
  const templates = councils.filter((c) => c.isPreset);
  const own = councils.filter((c) => !c.isPreset);

  return (
    <>
      <AppHeader right={<ServerStatus />} />
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-3 px-1">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-2xl font-semibold text-ink">Councils</h1>
            <p className="max-w-prose text-sm text-muted">
              Each council is a set of strictly scoped members, each with its own private
              sub-agents. Templates are shared and read-only; clone one to make it your own.
            </p>
          </div>
          <Link
            to={user ? '/councils/new' : '/login'}
            search={user ? {} : { redirect: '/councils/new' }}
            className="rounded-lg bg-accent-strong px-4 py-2 text-sm font-semibold text-hall hover:bg-accent"
          >
            New council
          </Link>
        </div>

        <section aria-labelledby="own-heading" className="flex flex-col gap-3">
          <h2 id="own-heading" className="px-1 font-display text-lg font-semibold text-ink">
            Your councils
          </h2>
          {!user ? (
            <p className="panel px-4 py-5 text-sm text-muted" data-testid="guest-councils">
              <Link
                to="/login"
                search={{ redirect: '/councils' }}
                className="text-accent hover:underline"
              >
                Sign in
              </Link>{' '}
              to build your own councils, pick the model each member uses, and keep your sessions.
              As a guest you can convene the templates below in demo mode.
            </p>
          ) : own.length === 0 ? (
            <p className="panel px-4 py-5 text-sm text-muted">
              No councils of your own yet. Clone a template below, or start a{' '}
              <Link to="/councils/new" className="text-accent hover:underline">
                new council
              </Link>
              .
            </p>
          ) : (
            <CouncilGrid councils={own} label="Your councils" signedIn />
          )}
        </section>

        <section aria-labelledby="templates-heading" className="flex flex-col gap-3">
          <h2 id="templates-heading" className="px-1 font-display text-lg font-semibold text-ink">
            Templates
          </h2>
          <CouncilGrid councils={templates} label="Templates" signedIn={user !== null} />
        </section>
      </main>
    </>
  );
}

function CouncilGrid({
  councils,
  label,
  signedIn,
}: {
  councils: CouncilSummary[];
  label: string;
  signedIn: boolean;
}) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2" aria-label={label}>
      {councils.map((council) => (
        <CouncilCard key={council.id} council={council} signedIn={signedIn} />
      ))}
    </ul>
  );
}

function CouncilCard({ council, signedIn }: { council: CouncilSummary; signedIn: boolean }) {
  const router = useRouter();
  const [cloning, setCloning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clone = async () => {
    setCloning(true);
    setError(null);
    try {
      const copy = await cloneCouncil(council.id);
      await router.invalidate();
      await router.navigate({ to: '/councils/$councilId/edit', params: { councilId: copy.id } });
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.message : 'The council could not be cloned.');
      setCloning(false);
    }
  };

  return (
    <li className="panel flex flex-col gap-2 p-4" data-testid="council-item">
      <div className="flex items-baseline gap-2">
        <h3 className="font-display text-lg font-semibold text-ink">{council.name}</h3>
        {council.isPreset && (
          <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-faint">
            Template
          </span>
        )}
        <span className="ml-auto text-xs text-faint tabular-nums">
          {council.agentCount} members
        </span>
      </div>
      <p className="flex-1 text-sm text-muted">{council.description}</p>
      <div className="flex flex-wrap gap-2 text-sm">
        <Link to="/councils/$councilId" params={{ councilId: council.id }} className={BUTTON}>
          View members
        </Link>
        {signedIn && !council.isPreset && (
          <Link
            to="/councils/$councilId/edit"
            params={{ councilId: council.id }}
            className={BUTTON}
          >
            Edit
          </Link>
        )}
        {signedIn && (
          <button
            type="button"
            disabled={cloning}
            onClick={() => void clone()}
            className={`${BUTTON} disabled:opacity-50`}
          >
            {cloning ? 'Cloning…' : 'Clone'}
          </button>
        )}
        <Link
          to="/"
          search={{ council: council.id }}
          className="rounded-lg bg-accent-strong px-3 py-1.5 font-semibold text-hall hover:bg-accent"
        >
          Convene
        </Link>
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </li>
  );
}
