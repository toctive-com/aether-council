import {
  headNameOf,
  indexCouncil,
  selectAgentStatus,
  selectAgentStatuses,
  selectFloorOpen,
  selectPendingPings,
  selectSubAgents,
  type AgentId,
  type MessageId,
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
import { ExportMenu } from '../ui/export/ExportMenu';
import { useCurrentUser } from '../auth/auth';
import { AppHeader } from '../ui/header/AppHeader';
import { CameraPresets } from '../ui/header/CameraPresets';
import { ConnectionBadge, ProviderBadge, WebSearchBadge } from '../ui/header/Badges';
import { PacingControls } from '../ui/header/PacingControls';
import { HallStage } from '../scene3d/HallStage';
import { hallAgentsFromView } from '../ui/hall/hall-state';
import { MODE_LABEL, PHASE_LABEL } from '../ui/labels';
import { FloorPanel } from '../ui/floor/FloorPanel';
import { HeadPanel } from '../ui/head/HeadPanel';
import { PlanView } from '../ui/plan/PlanView';
import { SourcesPanel } from '../ui/sources/SourcesPanel';
import { SummaryPanel } from '../ui/summary/SummaryPanel';
import { TranscriptDrawer, type TranscriptJumpRequest } from '../ui/transcript/TranscriptDrawer';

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
  const [jumpRequest, setJumpRequest] = useState<TranscriptJumpRequest | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const agents = useMemo(() => hallAgentsFromView(view), [view]);
  const index = useMemo(() => indexCouncil(view.council), [view.council]);
  // Only sessions started while signed in read links; a signed-in viewer is the owner.
  const readsLinks = useCurrentUser() !== null;
  const live = detail.live && view.closed === null && connection !== 'ended';
  const floorOpen = live && selectFloorOpen(view);
  const roundOver = view.phase === 'awaiting_user' || view.phase === 'spotlight';

  /** Runs a session command; failures surface as a notice. Resolves true on success. */
  const command = (run: () => Promise<void>, fallback: string): Promise<boolean> => {
    setActionError(null);
    return run().then(
      () => true,
      (err: unknown) => {
        setActionError(err instanceof ApiRequestError ? err.message : fallback);
        return false;
      },
    );
  };
  const changePacing = (change: { speed?: number; paused?: boolean; step?: true }) =>
    void command(
      () => sessionCommands.pacing(sessionId, change),
      'The pacing change did not reach the server.',
    );
  const spotlight = (agentId: AgentId | null) =>
    void command(
      () => sessionCommands.spotlight(sessionId, agentId),
      'The spotlight change did not reach the server.',
    );

  /** Opens a cited message: whole-council tab, drawer expanded, then scroll + highlight. */
  const showMessage = (messageId: MessageId) => {
    setTranscriptTab('all');
    setDrawerCollapsed(false);
    setJumpRequest((r) => ({ messageId, nonce: (r?.nonce ?? 0) + 1 }));
  };

  const selected = selectedAgentId && view.agents[selectedAgentId] ? selectedAgentId : null;
  // Card: the member you picked, else the one in the spotlight.
  const cardAgentId = selected ?? (live ? view.spotlightAgentId : null);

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
            <Link
              to="/sessions/$sessionId/replay"
              params={{ sessionId }}
              className="rounded-full border border-line px-2.5 py-1 text-muted hover:text-ink"
            >
              Replay
            </Link>
            <ExportMenu sessionId={sessionId} />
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
            {view.provider.webSearch && <WebSearchBadge mode={view.provider.webSearch} />}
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
        {view.provider.kind === 'mock' && <DemoNotice />}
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
            head={{ name: headNameOf(view.council), active: view.head.working }}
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
          {live && roundOver && (
            <FloorPanel
              index={index}
              spotlightAgentId={view.spotlightAgentId}
              pings={selectPendingPings(view)}
              floorOpen={floorOpen}
              responding={view.responding}
              speakerId={view.activeSpeaker?.agentId ?? null}
              onSpotlight={spotlight}
              onSend={(text) =>
                command(
                  () => sessionCommands.message(sessionId, text),
                  'The message did not reach the server.',
                )
              }
              onInvite={(id) =>
                void command(
                  () => sessionCommands.invite(sessionId, id),
                  'The invitation did not reach the server.',
                )
              }
              onDismiss={(id) =>
                void command(
                  () => sessionCommands.dismiss(sessionId, id),
                  'The dismissal did not reach the server.',
                )
              }
              readsLinks={readsLinks}
            />
          )}
          <HeadPanel
            view={view}
            index={index}
            onShowMessage={showMessage}
            readsLinks={readsLinks}
            {...(live ? { onAsk: (text: string) => sessionCommands.askHead(sessionId, text) } : {})}
          />
          {cardAgentId && (
            <AgentCard
              council={view.council}
              agentId={cardAgentId}
              status={selectAgentStatus(view, cardAgentId)}
              subAgents={selectSubAgents(view, cardAgentId)}
              spotlit={view.spotlightAgentId === cardAgentId}
              // The spotlighted member's card stays pinned for the whole 1-on-1.
              {...(selected ? { onClose: () => selectAgent(null) } : {})}
              actions={
                live && roundOver && view.spotlightAgentId !== cardAgentId ? (
                  <button
                    type="button"
                    disabled={!floorOpen}
                    onClick={() => {
                      spotlight(cardAgentId);
                      // Back to the whole-council transcript: other members' replies matter now.
                      selectAgent(null);
                    }}
                    className="rounded-md bg-accent-strong px-3 py-1 text-xs font-semibold text-hall disabled:opacity-40"
                  >
                    Discuss 1-on-1
                  </button>
                ) : undefined
              }
            />
          )}
          {view.summary && (
            <SummaryPanel
              summary={view.summary}
              index={index}
              view={view}
              onShowMessage={showMessage}
              headSummary={
                view.head.latestSummary
                  ? { name: headNameOf(view.council), summary: view.head.latestSummary }
                  : null
              }
            />
          )}
          {view.plan && <PlanView plan={view.plan} index={index} />}
          {view.sources.length > 0 && <SourcesPanel sources={view.sources} index={index} />}
        </section>
        <TranscriptDrawer
          view={view}
          tab={transcriptTab}
          jumpRequest={jumpRequest}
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

/** Demo sessions say why no real model answered, and how to get one. */
function DemoNotice() {
  const user = useCurrentUser();
  return (
    <p className="panel px-4 py-2 text-sm text-muted" data-testid="demo-notice">
      <span className="font-semibold text-status-flagged">Demo mode.</span> Members answer from
      scripted examples, not a language model.{' '}
      {user ? (
        <Link to="/settings" className="text-accent hover:underline">
          Add your OpenRouter key
        </Link>
      ) : (
        <Link to="/login" className="text-accent hover:underline">
          Sign in and add your OpenRouter key
        </Link>
      )}{' '}
      to run councils on real models.
    </p>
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
