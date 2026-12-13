import { Link, createFileRoute, redirect, useNavigate, useRouter } from '@tanstack/react-router';
import { deleteCouncil, getCouncil, rethrowNotFound, updateCouncil } from '../net/api';
import { requireSignedIn } from '../auth/auth';
import { CouncilEditor } from '../ui/editor/CouncilEditor';
import { toOutcome } from '../ui/editor/save-outcome';
import { AppHeader } from '../ui/header/AppHeader';
import { ServerStatus } from '../ui/header/ServerStatus';

/** Edit a saved council. Built-in councils are read-only, so they open a copy instead. */
export const Route = createFileRoute('/councils/$councilId_/edit')({
  beforeLoad: requireSignedIn,
  loader: async ({ params }) => {
    const record = await getCouncil(params.councilId).catch(rethrowNotFound);
    if (record.isPreset) {
      // Built-in councils cannot change; editing one starts a copy.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw redirect({ to: '/councils/new', search: { from: record.id } });
    }
    return record;
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `Edit ${loaderData?.name ?? 'council'} · AetherCouncil` }],
  }),
  component: EditCouncilPage,
});

function EditCouncilPage() {
  const record = Route.useLoaderData();
  const navigate = useNavigate();
  const router = useRouter();

  return (
    <>
      <AppHeader right={<ServerStatus />} />
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-3 px-1">
          <div className="min-w-0 flex-1">
            <Link
              to="/councils/$councilId"
              params={{ councilId: record.id }}
              className="text-xs text-muted hover:text-ink"
            >
              ← {record.name}
            </Link>
            <h1 className="font-display text-2xl font-semibold text-ink">Edit {record.name}</h1>
          </div>
          <Link
            to="/"
            search={{ council: record.id }}
            className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:border-line-strong"
          >
            Convene
          </Link>
        </div>
        <CouncilEditor
          key={record.id}
          initial={record.config}
          mode="edit"
          onSave={(config) =>
            toOutcome(async () => {
              await updateCouncil(record.id, config);
              await router.invalidate();
            }, 'The council could not be saved. Is the server running?')
          }
          onDelete={() =>
            toOutcome(async () => {
              await deleteCouncil(record.id);
              await router.invalidate();
              await navigate({ to: '/councils' });
            }, 'The council could not be deleted.')
          }
        />
      </main>
    </>
  );
}
