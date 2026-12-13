import { DEFAULT_COUNCIL_ID, SESSION_MODES, type SessionMode } from '@aether/shared';
import { createFileRoute, useNavigate, useRouterState } from '@tanstack/react-router';
import { useState } from 'react';
import { z } from 'zod';
import { useCurrentUser } from '../auth/auth';
import { getCouncil, listCouncils, rethrowNotFound } from '../net/api';
import { PromptComposer } from '../ui/compose/PromptComposer';
import { AgentCard } from '../ui/council/AgentCard';
import { AgentRoster } from '../ui/council/AgentRoster';
import { ROSTER_THRESHOLD } from '../ui/council/roster';
import { CouncilPicker } from '../ui/council/CouncilPicker';
import { AppHeader } from '../ui/header/AppHeader';
import { CameraPresets } from '../ui/header/CameraPresets';
import { ModeSwitcher } from '../ui/header/ModeSwitcher';
import { ServerStatus } from '../ui/header/ServerStatus';
import { HallStage } from '../scene3d/HallStage';
import { MODE_HINT } from '../ui/labels';

const SearchSchema = z.object({
  council: z.string().optional().catch(undefined),
  mode: z.enum(SESSION_MODES).optional().catch(undefined),
});

/** Start page: pick a council and a mode (both kept in the URL), preview the hall, convene. */
export const Route = createFileRoute('/')({
  validateSearch: SearchSchema,
  loaderDeps: ({ search }) => ({ council: search.council ?? DEFAULT_COUNCIL_ID }),
  loader: async ({ deps }) => {
    const [councils, council] = await Promise.all([
      listCouncils(),
      getCouncil(deps.council).catch(rethrowNotFound),
    ]);
    return { councils, council };
  },
  head: () => ({ meta: [{ title: 'AetherCouncil · Council Hall' }] }),
  component: HallPage,
});

function HallPage() {
  const { councils, council } = Route.useLoaderData();
  const navigate = useNavigate({ from: '/' });
  // The pending location updates on click, before the next council's loader resolves; the
  // committed search (Route.useSearch) would lag behind, making the controls feel stuck.
  const search = useRouterState({ select: (s) => SearchSchema.parse(s.location.search) });
  const mode: SessionMode = search.mode ?? 'problem';
  const [selected, setSelected] = useState<string | null>(null);
  const signedIn = useCurrentUser() !== null;
  const selectedAgent =
    selected && council.config.agents.some((a) => a.id === selected) ? selected : null;

  const setSearch = (patch: { council?: string; mode?: SessionMode }) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  return (
    <>
      <AppHeader
        center={<ModeSwitcher value={mode} onChange={(m) => setSearch({ mode: m })} />}
        right={
          <>
            <CameraPresets canFocus={selectedAgent !== null} />
            <ServerStatus />
          </>
        }
      />
      <main className="mx-auto grid w-full max-w-7xl flex-1 gap-4 p-3 sm:p-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="panel h-fit p-4">
          <CouncilPicker
            councils={councils}
            value={search.council ?? DEFAULT_COUNCIL_ID}
            onChange={(id) => setSearch({ council: id })}
          />
        </aside>
        <section aria-label={`${council.name} preview`} className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-1 px-1">
            <h1 className="font-display text-2xl font-semibold tracking-tight text-balance text-ink sm:text-3xl">
              {council.name}
            </h1>
            <p className="max-w-prose text-sm text-muted">{MODE_HINT[mode]}</p>
          </div>
          <HallStage
            council={council.config}
            agents={{}}
            mode={mode}
            phase={null}
            activeSpeakerId={null}
            spotlightAgentId={null}
            selectedAgentId={selectedAgent}
            onSelectAgent={setSelected}
            className="panel w-full p-2"
          />
          {council.config.agents.length > ROSTER_THRESHOLD && (
            <AgentRoster
              council={council.config}
              selectedAgentId={selectedAgent}
              onSelect={setSelected}
            />
          )}
          {selectedAgent && (
            <AgentCard
              council={council.config}
              agentId={selectedAgent}
              onClose={() => setSelected(null)}
            />
          )}
          <PromptComposer
            className="sticky bottom-2 z-10 sm:bottom-3"
            councilId={council.id}
            councilName={council.name}
            mode={mode}
            onModeChange={(m) => setSearch({ mode: m })}
            readsLinks={signedIn}
          />
        </section>
      </main>
    </>
  );
}
