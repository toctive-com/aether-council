import {
  headNameOf,
  indexCouncil,
  selectAgentStatus,
  selectAgentStatuses,
  selectSubAgents,
  type AgentId,
  type CouncilEvent,
  type MessageId,
} from '@aether/shared';
import { useMemo, useState, type ReactNode } from 'react';
import { HallStage } from '../../scene3d/HallStage';
import type { TranscriptTab } from '../../state/session-store';
import { AgentCard } from '../council/AgentCard';
import { AgentRoster } from '../council/AgentRoster';
import { ROSTER_THRESHOLD } from '../council/roster';
import { hallAgentsFromView } from '../hall/hall-state';
import { HeadPanel } from '../head/HeadPanel';
import { AppHeader } from '../header/AppHeader';
import { CameraPresets } from '../header/CameraPresets';
import { MODE_LABEL, PHASE_LABEL } from '../labels';
import { PlanView } from '../plan/PlanView';
import { SourcesPanel } from '../sources/SourcesPanel';
import { SummaryPanel } from '../summary/SummaryPanel';
import { TranscriptDrawer, type TranscriptJumpRequest } from '../transcript/TranscriptDrawer';
import { ReplayBar } from './ReplayBar';
import { phaseMarks, buildTimeline } from './replay';
import { useReplay } from './use-replay';

export interface ReplayWorkspaceProps {
  events: readonly CouncilEvent[];
  /** Where the replay came from, shown in the header ("Saved session", a file name…). */
  source: string;
  /** Extra header actions, e.g. a link back to the live session. */
  actions?: ReactNode;
}

/**
 * Plays a recorded session back through the same hall, transcript and plan views it had
 * live. Nothing reaches the server: the view is rebuilt from the event log alone.
 */
export function ReplayWorkspace({ events, source, actions }: ReplayWorkspaceProps) {
  const replay = useReplay(events);
  const marks = useMemo(() => phaseMarks(events, buildTimeline(events)), [events]);
  const [selected, setSelected] = useState<AgentId | null>(null);
  const [tab, setTab] = useState<TranscriptTab>('all');
  const [collapsed, setCollapsed] = useState(false);
  const [jumpRequest, setJumpRequest] = useState<TranscriptJumpRequest | null>(null);
  const view = replay.view;
  const index = useMemo(() => (view ? indexCouncil(view.council) : null), [view]);
  const agents = useMemo(() => (view ? hallAgentsFromView(view) : {}), [view]);
  if (!view || !index) return null;

  const selectedId = selected && view.agents[selected] ? selected : null;
  const selectAgent = (id: AgentId | null) => {
    setSelected(id);
    // Same rule as the live page: selecting filters to the member, clearing returns to all.
    setTab((t) => (id ? 'agent' : t === 'agent' ? 'all' : t));
  };
  const showMessage = (messageId: MessageId) => {
    setTab('all');
    setCollapsed(false);
    setJumpRequest((r) => ({ messageId, nonce: (r?.nonce ?? 0) + 1 }));
  };

  return (
    <>
      <AppHeader
        center={
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className="rounded-full bg-status-speaking/15 px-2.5 py-1 font-semibold text-status-speaking"
              data-testid="replay-badge"
            >
              Replay · {source}
            </span>
            <span className="rounded-full border border-line px-2.5 py-1 text-ink">
              {MODE_LABEL[view.mode]}
            </span>
            <span
              className="rounded-full bg-accent-soft px-2.5 py-1 text-ink"
              data-testid="session-phase"
              data-phase={view.phase}
            >
              {view.closed ? 'Session ended' : PHASE_LABEL[view.phase]}
            </span>
          </div>
        }
        right={
          <>
            <CameraPresets
              canFocus={
                selectedId !== null || view.activeSpeaker !== null || view.spotlightAgentId !== null
              }
            />
            {actions}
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
        <ReplayBar replay={replay} marks={marks} />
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
            selectedAgentId={selectedId}
            onSelectAgent={selectAgent}
            head={{ name: headNameOf(view.council), active: view.head.working }}
            className="panel w-full p-2"
          />
          {view.council.agents.length > ROSTER_THRESHOLD && (
            <AgentRoster
              council={view.council}
              statuses={selectAgentStatuses(view)}
              selectedAgentId={selectedId}
              onSelect={selectAgent}
            />
          )}
          {/* Read-only: the Head's private chat replays with the rest of the session. */}
          <HeadPanel view={view} index={index} onShowMessage={showMessage} />
          {selectedId && (
            <AgentCard
              council={view.council}
              agentId={selectedId}
              status={selectAgentStatus(view, selectedId)}
              subAgents={selectSubAgents(view, selectedId)}
              spotlit={view.spotlightAgentId === selectedId}
              onClose={() => selectAgent(null)}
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
          tab={tab}
          jumpRequest={jumpRequest}
          selectedAgentId={selectedId}
          onTabChange={setTab}
          onSelectAgent={selectAgent}
          collapsed={collapsed}
          onToggleCollapsed={() => setCollapsed((c) => !c)}
          className={
            collapsed
              ? 'lg:sticky lg:top-2 lg:h-[calc(100dvh-1rem)] lg:w-14'
              : 'h-[70dvh] w-full lg:sticky lg:top-2 lg:h-[calc(100dvh-1rem)] lg:w-[26rem] xl:w-[28rem]'
          }
        />
      </main>
    </>
  );
}
