import { Link, createFileRoute } from '@tanstack/react-router';
import { listCouncils } from '../net/api';
import { AppHeader } from '../ui/header/AppHeader';
import { ServerStatus } from '../ui/header/ServerStatus';

export const Route = createFileRoute('/councils/')({
  loader: () => listCouncils(),
  head: () => ({ meta: [{ title: 'Councils · AetherCouncil' }] }),
  component: CouncilsPage,
});

function CouncilsPage() {
  const councils = Route.useLoaderData();
  return (
    <>
      <AppHeader right={<ServerStatus />} />
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-3 px-1">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-2xl font-semibold text-ink">Councils</h1>
            <p className="max-w-prose text-sm text-muted">
              Each council is a set of strictly scoped members, each with its own private
              sub-agents. Built-in councils are read-only; copy one to make it your own.
            </p>
          </div>
          <Link
            to="/councils/new"
            className="rounded-lg bg-accent-strong px-4 py-2 text-sm font-semibold text-hall hover:bg-accent"
          >
            New council
          </Link>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2">
          {councils.map((council) => (
            <li
              key={council.id}
              className="panel flex flex-col gap-2 p-4"
              data-testid="council-item"
            >
              <div className="flex items-baseline gap-2">
                <h2 className="font-display text-lg font-semibold text-ink">{council.name}</h2>
                {council.isPreset && (
                  <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-faint">
                    Built in
                  </span>
                )}
                <span className="ml-auto text-xs text-faint tabular-nums">
                  {council.agentCount} members
                </span>
              </div>
              <p className="flex-1 text-sm text-muted">{council.description}</p>
              <div className="flex gap-2 text-sm">
                <Link
                  to="/councils/$councilId"
                  params={{ councilId: council.id }}
                  className="rounded-lg border border-line px-3 py-1.5 text-ink hover:border-line-strong"
                >
                  View members
                </Link>
                {council.isPreset ? (
                  <Link
                    to="/councils/new"
                    search={{ from: council.id }}
                    className="rounded-lg border border-line px-3 py-1.5 text-ink hover:border-line-strong"
                  >
                    Copy
                  </Link>
                ) : (
                  <Link
                    to="/councils/$councilId/edit"
                    params={{ councilId: council.id }}
                    className="rounded-lg border border-line px-3 py-1.5 text-ink hover:border-line-strong"
                  >
                    Edit
                  </Link>
                )}
                <Link
                  to="/"
                  search={{ council: council.id }}
                  className="rounded-lg bg-accent-strong px-3 py-1.5 font-semibold text-hall hover:bg-accent"
                >
                  Convene
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
