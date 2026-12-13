import { Link, createFileRoute, useNavigate, useRouter } from '@tanstack/react-router';
import { z } from 'zod';
import { createCouncil, getCouncil, listCouncils, rethrowNotFound } from '../net/api';
import { requireSignedIn } from '../auth/auth';
import { CouncilEditor } from '../ui/editor/CouncilEditor';
import { blankCouncil, copyOfCouncil } from '../ui/editor/council-draft';
import { toOutcome } from '../ui/editor/save-outcome';
import { AppHeader } from '../ui/header/AppHeader';
import { ServerStatus } from '../ui/header/ServerStatus';

const SearchSchema = z.object({ from: z.string().optional().catch(undefined) });

/** New council: blank, or a copy of an existing one (`?from=<id>`). */
export const Route = createFileRoute('/councils/new')({
  validateSearch: SearchSchema,
  beforeLoad: requireSignedIn,
  loaderDeps: ({ search }) => ({ from: search.from }),
  loader: async ({ deps }) => {
    const councils = await listCouncils();
    const taken = new Set(councils.map((c) => c.id));
    if (deps.from) {
      const source = await getCouncil(deps.from).catch(rethrowNotFound);
      return { draft: copyOfCouncil(source.config, taken), sourceName: source.name };
    }
    const draft = blankCouncil();
    let id = draft.id;
    for (let n = 2; taken.has(id); n += 1) id = `${draft.id}-${n}`;
    return { draft: { ...draft, id }, sourceName: null };
  },
  head: () => ({ meta: [{ title: 'New council · AetherCouncil' }] }),
  component: NewCouncilPage,
});

function NewCouncilPage() {
  const { draft, sourceName } = Route.useLoaderData();
  const navigate = useNavigate();
  const router = useRouter();

  return (
    <>
      <AppHeader right={<ServerStatus />} />
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-3 sm:p-4">
        <div className="px-1">
          <Link to="/councils" className="text-xs text-muted hover:text-ink">
            ← Councils
          </Link>
          <h1 className="font-display text-2xl font-semibold text-ink">
            {sourceName ? `New council from ${sourceName}` : 'New council'}
          </h1>
          <p className="max-w-prose text-sm text-muted">
            Give every member one lane: what it owns, what it defers and to whom, which other lanes
            it watches, and the private sub-agents it consults. Or import a JSON file.
          </p>
        </div>
        <CouncilEditor
          // A different source means a different starting draft.
          key={draft.id}
          initial={draft}
          mode="create"
          onSave={(config) =>
            toOutcome(async () => {
              const record = await createCouncil(config);
              await router.invalidate();
              await navigate({ to: '/councils/$councilId', params: { councilId: record.id } });
            }, 'The council could not be saved. Is the server running?')
          }
        />
      </main>
    </>
  );
}
