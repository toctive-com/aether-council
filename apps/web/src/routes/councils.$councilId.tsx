import { headNameOf, indexCouncil, intersectionMatrix, modelsNamedBy } from '@aether/shared';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useMemo } from 'react';
import { getCouncil, rethrowNotFound } from '../net/api';
import { AgentCard } from '../ui/council/AgentCard';
import { AppHeader } from '../ui/header/AppHeader';
import { ServerStatus } from '../ui/header/ServerStatus';

export const Route = createFileRoute('/councils/$councilId')({
  loader: ({ params }) => getCouncil(params.councilId).catch(rethrowNotFound),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.name ?? 'Council'} · AetherCouncil` }],
  }),
  component: CouncilPage,
});

function CouncilPage() {
  const council = Route.useLoaderData();
  const index = useMemo(() => indexCouncil(council.config), [council]);
  const matrix = useMemo(() => intersectionMatrix(index), [index]);
  const models = useMemo(() => modelsNamedBy(council.config), [council]);

  return (
    <>
      <AppHeader right={<ServerStatus />} />
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-3 px-1">
          <div className="min-w-0 flex-1">
            <Link to="/councils" className="text-xs text-muted hover:text-ink">
              ← Councils
            </Link>
            <h1 className="font-display text-2xl font-semibold text-ink">{council.name}</h1>
            <p className="max-w-prose text-sm text-muted">{council.description}</p>
            {models.length > 0 && (
              <p className="mt-1 text-xs text-faint" data-testid="council-models">
                Models: <span className="font-mono">{models.join(' · ')}</span>
              </p>
            )}
            <p className="mt-1 text-xs text-faint" data-testid="council-head">
              Head of Council: <span className="text-muted">{headNameOf(council.config)}</span>
              {council.config.head?.model && (
                <>
                  {' '}
                  · <span className="font-mono">{council.config.head.model}</span>
                </>
              )}
            </p>
          </div>
          {council.isPreset ? (
            <Link
              to="/councils/new"
              search={{ from: council.id }}
              className="rounded-lg border border-line px-4 py-2 text-sm text-ink hover:border-line-strong"
            >
              Copy and edit
            </Link>
          ) : (
            <Link
              to="/councils/$councilId/edit"
              params={{ councilId: council.id }}
              className="rounded-lg border border-line px-4 py-2 text-sm text-ink hover:border-line-strong"
            >
              Edit council
            </Link>
          )}
          <Link
            to="/"
            search={{ council: council.id }}
            className="rounded-lg bg-accent-strong px-4 py-2 text-sm font-semibold text-hall hover:bg-accent"
          >
            Convene this council
          </Link>
        </div>

        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {council.config.agents.map((agent) => (
            <li key={agent.id}>
              <AgentCard council={council.config} agentId={agent.id} className="h-full" />
            </li>
          ))}
        </ul>

        <section className="panel p-4" aria-labelledby="xexam">
          <h2 id="xexam" className="font-display text-lg font-semibold text-ink">
            Who may cross-examine whom
          </h2>
          <p className="mb-3 text-sm text-muted">
            A member may only challenge claims on tags it watches, and only from its own lane.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs tracking-[0.1em] text-faint uppercase">
                  <th className="py-2 pr-4 font-semibold">Member</th>
                  <th className="py-2 font-semibold">Watches (and may challenge)</th>
                </tr>
              </thead>
              <tbody>
                {council.config.agents.map((agent) => {
                  const rows = Object.entries(matrix[agent.id] ?? {});
                  return (
                    <tr key={agent.id} className="border-b border-line/60 align-top">
                      <td className="py-2 pr-4 whitespace-nowrap text-ink">
                        <span
                          aria-hidden
                          className="mr-2 inline-block size-2 rounded-full"
                          style={{ background: agent.color }}
                        />
                        {agent.name}
                      </td>
                      <td className="py-2 text-muted">
                        {rows.length === 0
                          ? 'Nothing: this member never cross-examines.'
                          : rows
                              .map(
                                ([owner, tags]) =>
                                  `${index.agent(owner)?.name ?? owner}: ${tags.map((t) => index.scopeItem(t)?.label ?? t).join(', ')}`,
                              )
                              .join(' · ')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </>
  );
}
