import {
  selectAgentStatus,
  selectAgentStatuses,
  selectSubAgents,
  type SessionView,
} from '@aether/shared';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useLayoutEffect, useMemo, useState } from 'react';
import {
  ApiRequestError,
  getSession,
  rethrowNotFound,
  sessionCommands,
  type SessionDetail,
} from '../net/api';
import { useSessionStore } from '../state/session-store';
import { useSessionConnection } from '../state/use-session-connection';
import { AgentCard } from '../ui/council/AgentCard';
import { AgentRoster } from '../ui/council/AgentRoster';
import { ROSTER_THRESHOLD } from '../ui/council/roster';
import { AppHeader } from '../ui/header/AppHeader';
import { CameraPresets } from '../ui/header/CameraPresets';
import { ConnectionBadge, ProviderBadge } from '../ui/header/Badges';
import { PacingControls } from '../ui/header/PacingControls';
import { HallStage } from '../scene3d/HallStage';
import { hallAgentsFromView } from '../ui/hall/hall-state';
import { MODE_LABEL, PHASE_LABEL } from '../ui/labels';
import { TranscriptDrawer } from '../ui/transcript/TranscriptDrawer';

export const Route = createFileRoute('/sessions/$sessionId')({
  loader: ({ params }) => getSession(params.sessionId).catch(rethrowNotFound),
  head: ({ loaderData }) => ({
    meta: [
      {
        title: loaderData
          ? `${loaderData.session.councilName} · AetherCouncil`
          : 'Session · AetherCouncil',
      },
    ],
  }),
  component: SessionPage,
});

function SessionPage() {
  const detail = Route.useLoaderData();
  const { sessionId } = Route.useParams();

  // Hydrate before effects run so the stream resumes from the snapshot's last seq.
  // The first render uses the loader snapshot, which matches the server-rendered HTML.
  useLayoutEffect(() => {
    useSessionStore.getState().hydrate(sessionId, detail.view);
  }, [sessionId, detail]);
  useSessionConnection(sessionId);

  const storeView = useSessionStore((s) => (s.sessionId === sessionId ? s.view : null));
  const view = storeView ?? detail.view;
  if (!view) return <StartingSession detail={detail} />;
  return <SessionWorkspace sessionId={sessionId} detail={detail} view={view} />;
}

function SessionWorkspace({
  sessionId,
  detail,
  view,
}: {
  sessionId: string;
  detail: SessionDetail;
  view: SessionView;
}) {
  const connection = useSessionStore((s) => s.connection);
  const connectionError = useSessionStore((s) => s.connectionError);
  const selectedAgentId = useSessionStore((s) => s.selectedAgentId);
  const transcriptTab = useSessionStore((s) => s.transcriptTab);
  const selectAgent = useSessionStore((s) => s.selectAgent);
  const setTranscriptTab = useSessionStore((s) => s.setTranscriptTab);
  const [drawerCollapsed, setDrawerCollapsed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const agents = useMemo(() => hallAgentsFromView(view), [view]);
  const live = detail.live && view.closed === null && connection !== 'ended';

  const changePacing = (change: { speed?: number; paused?: boolean; step?: true }) => {
    setActionError(null);
    sessionCommands
      .pacing(sessionId, change)
      .catch((err: unknown) =>
        setActionError(
          err instanceof ApiRequestError
            ? err.message
            : 'The pacing change did not reach the server.',
        ),
      );
  };

  const selected = selectedAgentId && view.agents[selectedAgentId] ? selectedAgentId : null;

  return (
    <>
      <AppHeader
        center={
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className="rounded-full border border-line px-2.5 py-1 text-ink"
              data-testid="session-mode"
            >
              {MODE_LABEL[view.mode]}
            </span>
            <span
              className="rounded-full bg-accent-soft px-2.5 py-1 text-ink"
              data-testid="session-phase"
              data-phase={view.phase}
            >
              {view.closed ? 'Session ended' : PHASE_LABEL[view.phase]}
            </span>
            <Link
              to="/"
              search={{ council: detail.session.councilId, mode: view.mode }}
              className="rounded-full border border-line px-2.5 py-1 text-muted hover:text-ink"
            >
              New session
            </Link>
          </div>
        }
        right={
          <>
            <CameraPresets
              canFocus={
                selected !== null || view.activeSpeaker !== null || view.spotlightAgentId !== null
              }
            />
            <PacingControls
              speed={view.pacing.speed}
              paused={view.pacing.paused}
              enabled={live}
              onChange={changePacing}
            />
            <ProviderBadge kind={view.provider.kind} model={view.provider.councilModel} />
            <ConnectionBadge state={connection} error={connectionError} />
          </>
        }
      />
      <div className="mx-2 mt-2 flex flex-col gap-2 sm:mx-3">
        <p className="panel px-4 py-2.5 text-sm text-ink" data-testid="session-prompt">
          <span className="mr-2 text-xs font-semibold tracking-[0.14em] text-faint uppercase">
            {view.council.name}
          </span>
          {view.prompt}
        </p>
        <Notices
          view={view}
          connectionError={connection === 'error' ? connectionError : null}
          actionError={actionError}
          interrupted={detail.status === 'interrupted'}
        />
      </div>
      <main className="flex min-h-0 flex-1 flex-col gap-3 p-2 sm:p-3 lg:flex-row">
        <section aria-label="Council hall" className="flex min-w-0 flex-1 flex-col gap-3">
          <HallStage
            council={view.council}
            agents={agents}
            mode={view.mode}
            phase={view.phase}
            activeSpeakerId={view.activeSpeaker?.agentId ?? null}
            spotlightAgentId={view.spotlightAgentId}
            selectedAgentId={selected}
            onSelectAgent={selectAgent}
            className="panel w-full p-2"
          />
          {view.council.agents.length > ROSTER_THRESHOLD && (
            <AgentRoster
              council={view.council}
              statuses={selectAgentStatuses(view)}
              selectedAgentId={selected}
              onSelect={selectAgent}
            />
          )}
          {selected && (
            <AgentCard
              council={view.council}
              agentId={selected}
              status={selectAgentStatus(view, selected)}
              subAgents={selectSubAgents(view, selected)}
              onClose={() => selectAgent(null)}
            />
          )}
        </section>
        <TranscriptDrawer
          view={view}
          tab={transcriptTab}
          selectedAgentId={selected}
          onTabChange={setTranscriptTab}
          onSelectAgent={selectAgent}
          collapsed={drawerCollapsed}
          onToggleCollapsed={() => setDrawerCollapsed((c) => !c)}
          className={
            drawerCollapsed
              ? 'lg:sticky lg:top-2 lg:h-[calc(100dvh-1rem)] lg:w-14'
              : 'h-[70dvh] w-full lg:sticky lg:top-2 lg:h-[calc(100dvh-1rem)] lg:w-[26rem] xl:w-[28rem]'
          }
        />
      </main>
    </>
  );
}

function Notices({
  view,
  connectionError,
  actionError,
  interrupted,
}: {
  view: SessionView;
  connectionError: string | null;
  actionError: string | null;
  interrupted: boolean;
}) {
  const notices: { tone: 'danger' | 'warn' | 'info'; text: string }[] = [];
  if (interrupted)
    notices.push({
      tone: 'info',
      text: 'This session was interrupted by a server restart. It can be read and exported but not continued.',
    });
  if (connectionError) notices.push({ tone: 'danger', text: connectionError });
  if (actionError) notices.push({ tone: 'danger', text: actionError });
  if (view.lastError)
    notices.push({
      tone: view.lastError.recoverable ? 'warn' : 'danger',
      text: view.lastError.message,
    });
  if (notices.length === 0) return null;
  const tone = {
    danger: 'border-danger/50 text-danger',
    warn: 'border-status-flagged/50 text-status-flagged',
    info: 'border-line text-muted',
  };
  return (
    <ul aria-label="Notices" className="flex flex-col gap-1.5">
      {notices.map((n) => (
        <li
          key={n.text}
          role={n.tone === 'info' ? undefined : 'alert'}
          className={`panel px-4 py-2 text-sm ${tone[n.tone]}`}
        >
          {n.text}
        </li>
      ))}
    </ul>
  );
}

function StartingSession({ detail }: { detail: SessionDetail }) {
  return (
    <>
      <AppHeader />
      <main className="flex flex-1 items-center justify-center p-6">
        <p className="panel px-6 py-4 text-sm text-muted" role="status">
          Convening the {detail.session.councilName}…
        </p>
      </main>
    </>
  );
}
