import {
  headNameOf,
  indexCouncil,
  selectTranscript,
  type AgentId,
  type CouncilAgent,
  type CouncilIndex,
  type MessageId,
  type SessionView,
  type TranscriptEntry,
  type TranscriptFilter,
} from '@aether/shared';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { TranscriptTab } from '../../state/session-store';
import { sourceLookup } from '../sources/sources';
import { TranscriptEntryView } from './TranscriptEntry';

export interface TranscriptDrawerProps {
  view: SessionView;
  tab: TranscriptTab;
  selectedAgentId: AgentId | null;
  onTabChange(tab: TranscriptTab): void;
  onSelectAgent(agentId: AgentId | null): void;
  collapsed: boolean;
  onToggleCollapsed(): void;
  /** Sizing and placement. The drawer sets no height of its own; the page decides it. */
  className?: string;
  /**
   * Scroll to and highlight a message (e.g. a summary citation). A new `nonce` repeats the
   * jump for the same message. The parent makes the message visible first: drawer expanded,
   * on a tab that lists it.
   */
  jumpRequest?: TranscriptJumpRequest | null;
}

export interface TranscriptJumpRequest {
  messageId: MessageId;
  nonce: number;
}

/** Distance from the bottom (px) within which the log keeps following new content. */
const STICK_THRESHOLD_PX = 48;
const HIGHLIGHT_MS = 1600;
/** How long after a jump scroll events cannot re-pin the list to the live edge. */
const JUMP_SETTLE_MS = 1000;
/**
 * Frames to keep looking for a cited message: an expanded drawer or switched tab may render
 * its entries a few frames late on a busy machine, and a citation must never do nothing.
 */
const JUMP_MAX_FRAMES = 60;
const AGENT_TAB_HINT = 'Select an agent in the hall';

/** Live council transcript: filter tabs, auto-following log, collapsible to a rail. */
export function TranscriptDrawer(props: TranscriptDrawerProps): JSX.Element {
  const { view, tab, selectedAgentId, collapsed } = props;
  const council = useMemo(() => indexCouncil(view.council), [view.council]);
  const selectedAgent = selectedAgentId === null ? undefined : council.agent(selectedAgentId);
  const planAvailable = view.mode === 'goal';
  const activeTab: TranscriptTab =
    (tab === 'agent' && !selectedAgent) || (tab === 'plan' && !planAvailable) ? 'all' : tab;

  const filter = useMemo<TranscriptFilter>(
    () =>
      activeTab === 'agent' && selectedAgent
        ? { kind: 'agent', agentId: selectedAgent.id }
        : { kind: activeTab === 'plan' ? 'plan' : 'all' },
    [activeTab, selectedAgent],
  );
  const entries = useMemo(() => selectTranscript(view, filter), [view, filter]);

  // Entries re-render only when their props change, so callbacks must keep their identity
  // even if the parent passes a fresh closure on every render.
  const latestProps = useRef(props);
  useLayoutEffect(() => {
    latestProps.current = props;
  });
  const selectAgent = useCallback(
    (id: AgentId | null) => latestProps.current.onSelectAgent(id),
    [],
  );
  const toggleCollapsed = () => props.onToggleCollapsed();

  // Each request is honoured once, even when a tab switch remounts the log afterwards.
  const handledJumpNonce = useRef<number | null>(null);
  const takeJump = useCallback((): MessageId | null => {
    const request = latestProps.current.jumpRequest;
    if (!request || request.nonce === handledJumpNonce.current) return null;
    handledJumpNonce.current = request.nonce;
    return request.messageId;
  }, []);

  const ids = useId();
  const panelId = `${ids}-panel`;
  const tabId = (t: TranscriptTab) => `${ids}-tab-${t}`;
  const countLabel = `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`;

  if (collapsed) {
    return (
      <aside
        data-testid="transcript"
        data-collapsed="true"
        aria-label="Council transcript"
        className={`panel flex w-12 shrink-0 flex-col items-center gap-3 py-3 ${props.className ?? ''}`}
      >
        <button
          type="button"
          aria-expanded={false}
          aria-label="Expand council transcript"
          title="Expand council transcript"
          onClick={toggleCollapsed}
          className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-panel-raised hover:text-ink"
        >
          <ChevronIcon direction="left" />
        </button>
        <span
          className="rounded-full bg-panel-raised px-1.5 py-0.5 text-[11px] font-medium text-muted tabular-nums"
          aria-label={countLabel}
          title={countLabel}
        >
          {entries.length}
        </span>
        <span
          aria-hidden
          className="mt-1 text-[11px] font-medium tracking-[0.18em] text-faint uppercase [writing-mode:vertical-rl]"
        >
          Transcript
        </span>
      </aside>
    );
  }

  const tabs: TabSpec[] = [
    { key: 'all', label: 'All council', enabled: true },
    { key: 'agent', label: '', enabled: selectedAgent !== undefined, agent: selectedAgent },
    ...(planAvailable ? [{ key: 'plan' as const, label: 'Goal plan', enabled: true }] : []),
  ];

  return (
    <aside
      data-testid="transcript"
      data-collapsed="false"
      aria-label="Council transcript"
      className={`@container panel flex min-h-0 w-full max-w-[440px] min-w-0 flex-col overflow-hidden ${props.className ?? ''}`}
    >
      <header className="flex items-center gap-2 border-b border-line px-3.5 pt-3 pb-2.5">
        <h2 className="font-display text-sm font-semibold tracking-wide text-ink">
          Council transcript
        </h2>
        <span
          className="rounded-full bg-panel-raised px-1.5 py-px text-[11px] text-muted tabular-nums"
          aria-label={countLabel}
          data-testid="transcript-count"
        >
          {entries.length}
        </span>
        <button
          type="button"
          aria-expanded={true}
          aria-label="Collapse council transcript"
          title="Collapse council transcript"
          onClick={toggleCollapsed}
          className="ml-auto flex size-7 items-center justify-center rounded-md text-muted hover:bg-panel-raised hover:text-ink"
        >
          <ChevronIcon direction="right" />
        </button>
      </header>

      <TabList
        tabs={tabs}
        activeTab={activeTab}
        panelId={panelId}
        tabId={tabId}
        hintId={`${ids}-agent-hint`}
        onTabChange={(next) => props.onTabChange(next)}
      />

      {activeTab === 'agent' && selectedAgent && (
        <p className="flex items-center gap-2 border-b border-line/60 px-3.5 py-1.5 text-[11px] text-faint">
          <span className="min-w-0 truncate">Everything involving {selectedAgent.name}</span>
          <button
            type="button"
            onClick={() => selectAgent(null)}
            className="ml-auto shrink-0 rounded-sm text-muted hover:text-accent hover:underline"
          >
            Show all
          </button>
        </p>
      )}

      <div
        role="tabpanel"
        id={panelId}
        aria-labelledby={tabId(activeTab)}
        className="relative flex min-h-0 flex-1 flex-col"
      >
        <TranscriptLog
          // A fresh log per filter: scroll position, "seen" state and announcements reset.
          key={filter.kind === 'agent' ? `agent:${filter.agentId}` : filter.kind}
          view={view}
          council={council}
          entries={entries}
          onSelectAgent={selectAgent}
          jumpNonce={props.jumpRequest?.nonce ?? null}
          takeJump={takeJump}
          empty={<EmptyState view={view} tab={activeTab} agent={selectedAgent} />}
        />
      </div>
    </aside>
  );
}

/* ------------------------------------------------------------------------- tabs */

interface TabSpec {
  key: TranscriptTab;
  label: string;
  enabled: boolean;
  agent?: CouncilAgent | undefined;
}

function TabList({
  tabs,
  activeTab,
  panelId,
  tabId,
  hintId,
  onTabChange,
}: {
  tabs: TabSpec[];
  activeTab: TranscriptTab;
  panelId: string;
  tabId: (tab: TranscriptTab) => string;
  hintId: string;
  onTabChange: (tab: TranscriptTab) => void;
}) {
  const refs = useRef<Partial<Record<TranscriptTab, HTMLButtonElement | null>>>({});

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = tabs.filter((t) => t.enabled).map((t) => t.key);
    const at = enabled.indexOf(activeTab);
    const next = nextTab(enabled, at, event.key);
    if (next === null) return;
    event.preventDefault();
    refs.current[next]?.focus();
    if (next !== activeTab) onTabChange(next);
  };

  return (
    <div
      role="tablist"
      aria-label="Transcript filter"
      onKeyDown={onKeyDown}
      className="flex min-w-0 gap-1 border-b border-line px-2 pt-1.5"
    >
      {tabs.map((t) => {
        const selected = t.key === activeTab;
        return (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[t.key] = el;
            }}
            type="button"
            role="tab"
            id={tabId(t.key)}
            aria-selected={selected}
            aria-controls={panelId}
            aria-disabled={!t.enabled || undefined}
            aria-describedby={!t.enabled ? hintId : undefined}
            title={!t.enabled ? AGENT_TAB_HINT : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              if (t.enabled && !selected) onTabChange(t.key);
            }}
            className={`-mb-px flex min-w-0 items-center gap-1.5 border-b-2 px-2 pt-1 pb-2 text-xs font-medium whitespace-nowrap transition-colors ${
              t.key === 'agent' ? 'flex-1 basis-0' : 'shrink-0'
            } ${
              selected
                ? 'border-accent text-ink'
                : t.enabled
                  ? 'border-transparent text-muted hover:text-ink'
                  : 'cursor-not-allowed border-transparent text-faint/80'
            }`}
          >
            {t.key === 'agent' ? <AgentTabLabel agent={t.agent} /> : t.label}
          </button>
        );
      })}
      <span id={hintId} className="sr-only">
        {AGENT_TAB_HINT}
      </span>
    </div>
  );
}

function AgentTabLabel({ agent }: { agent: CouncilAgent | undefined }) {
  if (!agent) {
    return (
      <>
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full border border-dashed border-faint"
        />
        <span className="truncate">Agent + sub-agents</span>
      </>
    );
  }
  return (
    <>
      <span
        aria-hidden
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: agent.color }}
      />
      <span className="truncate">{agent.name}</span>
      <span className="hidden shrink-0 text-faint @sm:inline">+ sub-agents</span>
    </>
  );
}

function nextTab(enabled: TranscriptTab[], at: number, key: string): TranscriptTab | null {
  if (enabled.length === 0) return null;
  const n = enabled.length;
  const from = at < 0 ? 0 : at;
  switch (key) {
    case 'ArrowRight':
      return enabled[(from + 1) % n] ?? null;
    case 'ArrowLeft':
      return enabled[(from - 1 + n) % n] ?? null;
    case 'Home':
      return enabled[0] ?? null;
    case 'End':
      return enabled[n - 1] ?? null;
    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- log */

interface ScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

function isNearBottom(m: ScrollMetrics, threshold = STICK_THRESHOLD_PX): boolean {
  return m.scrollHeight - m.scrollTop - m.clientHeight <= threshold;
}

/**
 * Changes whenever visible content grows: a new entry, or more text in a streaming one.
 * Drives auto-follow and the "Jump to latest" button.
 */
function contentSignature(entries: readonly TranscriptEntry[]): string {
  let streamed = 0;
  for (const e of entries) if (e.kind === 'agent' && e.streaming) streamed += e.text.length;
  return `${entries.length}:${streamed}`;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

function TranscriptLog({
  view,
  council,
  entries,
  onSelectAgent,
  jumpNonce,
  takeJump,
  empty,
}: {
  view: SessionView;
  council: CouncilIndex;
  entries: readonly TranscriptEntry[];
  onSelectAgent: (agentId: AgentId) => void;
  /** Changes when the parent asks for a jump; `takeJump` yields the message once. */
  jumpNonce: number | null;
  takeJump: () => MessageId | null;
  empty: ReactNode;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const signature = contentSignature(entries);
  const [pinned, setPinned] = useState(true);
  const [seenSignature, setSeenSignature] = useState(signature);
  const [highlightId, setHighlightId] = useState<MessageId | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /**
   * True while a jump's smooth scroll runs. Its first scroll events are still near the
   * bottom; re-pinning on them would snap the list back to the live edge mid-jump.
   */
  const jumping = useRef(false);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Follow new content while the reader is at the bottom.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (pinned && el) el.scrollTop = el.scrollHeight;
  }, [signature, pinned]);

  useEffect(
    () => () => {
      clearTimeout(highlightTimer.current);
      clearTimeout(jumpTimer.current);
    },
    [],
  );

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const near = isNearBottom(el);
    // Record what the reader had seen when they leave the bottom (and keep it fresh while there).
    if (near || pinned) setSeenSignature(signature);
    if (!jumping.current) setPinned(near);
  };

  const jumpToLatest = () => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    setPinned(true);
    setSeenSignature(signature);
  };

  /** Scrolls to and highlights a message; false when it is not rendered (yet). */
  const jumpTo = useCallback((messageId: MessageId): boolean => {
    const target = listRef.current?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(messageId)}"]:is([data-kind="agent"], [data-kind="user"], [data-kind="head_directive"])`,
    );
    if (!target) return false;
    jumping.current = true;
    clearTimeout(jumpTimer.current);
    // A smooth scroll is over well within this; `scrollend` is not in every browser.
    jumpTimer.current = setTimeout(() => (jumping.current = false), JUMP_SETTLE_MS);
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({
        block: 'center',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }
    setHighlightId(messageId);
    clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS);
    return true;
  }, []);

  // Next frame: a log remounted by the tab switch has laid out its entries by then. The
  // request is taken inside the callback so a cancelled frame (StrictMode) does not lose it.
  useEffect(() => {
    if (jumpNonce === null) return;
    let frame = 0;
    let messageId: MessageId | null = null;
    let tries = 0;
    const attempt = () => {
      if (messageId === null) {
        messageId = takeJump();
        if (messageId === null) return;
        // Reading a cited message is not following the live edge.
        setPinned(false);
      }
      if (jumpTo(messageId) || ++tries >= JUMP_MAX_FRAMES) return;
      frame = requestAnimationFrame(attempt);
    };
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [jumpNonce, takeJump, jumpTo]);

  const sources = useMemo(() => sourceLookup(view.sources), [view.sources]);

  const visibleMessageIds = useMemo(() => {
    const ids = new Set<MessageId>();
    for (const e of entries) {
      const id = ownMessageId(e);
      if (id !== null) ids.add(id);
    }
    return ids;
  }, [entries]);

  // Announce finished agent messages politely; streaming text itself is never live.
  let lastCompleted: TranscriptEntry | undefined;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e?.kind === 'agent' && !e.streaming) {
      lastCompleted = e;
      break;
    }
  }
  const lastCompletedId = lastCompleted?.kind === 'agent' ? lastCompleted.messageId : null;
  // Messages already finished when the log mounted (history, tab switch) are not announced.
  const [initialCompletedId] = useState(lastCompletedId);
  const announcement =
    lastCompleted?.kind === 'agent' && lastCompletedId !== initialCompletedId
      ? `${council.agent(lastCompleted.agentId)?.name ?? lastCompleted.agentId} finished speaking`
      : null;

  const showJump = !pinned && signature !== seenSignature;

  return (
    <>
      <div
        ref={listRef}
        role="log"
        // role=log implies aria-live=polite; streamed tokens must not be read out word by word.
        // Finished messages are announced through the dedicated polite region instead.
        aria-live="off"
        aria-label="Transcript entries"
        onScroll={onScroll}
        tabIndex={0}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-3 [scrollbar-color:var(--color-line-strong)_transparent] [scrollbar-width:thin]"
      >
        {entries.length === 0 ? (
          empty
        ) : (
          <div className="flex flex-col gap-2.5">
            {entries.map((entry) => {
              const replyTo = entry.kind === 'agent' ? entry.inReplyToMessageId : null;
              return (
                <TranscriptEntryView
                  key={entryKey(entry)}
                  entry={entry}
                  council={council}
                  sources={sources}
                  replyToName={replyTo === null ? null : replyAuthor(view, council, replyTo)}
                  replyTargetVisible={replyTo !== null && visibleMessageIds.has(replyTo)}
                  highlighted={highlightId !== null && ownMessageId(entry) === highlightId}
                  onSelectAgent={onSelectAgent}
                  onJumpTo={jumpTo}
                />
              );
            })}
          </div>
        )}
      </div>

      {showJump && (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-accent/40 bg-panel-solid/95 px-3 py-1.5 text-xs font-medium text-accent shadow-lg hover:bg-panel-raised"
        >
          <ChevronIcon direction="down" />
          Jump to latest
        </button>
      )}

      <div
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="transcript-announcer"
      >
        {announcement && <p key={lastCompletedId}>{announcement}</p>}
      </div>
    </>
  );
}

/** Stable, unique React key per entry kind (non-message entries are unique per event seq). */
function entryKey(entry: TranscriptEntry): string {
  switch (entry.kind) {
    case 'agent':
    case 'user':
    case 'head_directive':
      return `${entry.kind}:${entry.messageId}`;
    default:
      return `${entry.kind}:${entry.seq}`;
  }
}

/** The message an entry *is* (deferrals only reference the message they were raised in). */
function ownMessageId(entry: TranscriptEntry): MessageId | null {
  return entry.kind === 'agent' || entry.kind === 'user' || entry.kind === 'head_directive'
    ? entry.messageId
    : null;
}

function replyAuthor(
  view: SessionView,
  council: CouncilIndex,
  messageId: MessageId,
): string | null {
  const at = view.messageIndex[messageId];
  const target = at === undefined ? undefined : view.transcript[at];
  if (target?.kind === 'agent') return council.agent(target.agentId)?.name ?? target.agentId;
  if (target?.kind === 'user') return 'you';
  if (target?.kind === 'head_directive') return headNameOf(council.council);
  return null;
}

/* ------------------------------------------------------------------ empty state */

function EmptyState({
  view,
  tab,
  agent,
}: {
  view: SessionView;
  tab: TranscriptTab;
  agent: CouncilAgent | undefined;
}) {
  const consulting = view.phase === 'dispatch' || view.phase === 'subagents';
  let title: string;
  let detail: string;
  if (tab === 'plan') {
    title = 'No plan contributions yet.';
    detail = 'Each agent adds steps for its own lane once the planning round starts.';
  } else if (tab === 'agent' && agent) {
    title = `${agent.name} has nothing on the record yet.`;
    detail = consulting
      ? 'Its sub-agents are still working; findings will appear here.'
      : 'Its turns, findings, deferrals and raised hands will appear here.';
  } else if (consulting) {
    title = 'The council is still consulting its sub-agents.';
    detail = 'Agents speak once their squads report back.';
  } else if (view.closed !== null) {
    title = 'This session ended without a transcript.';
    detail = 'Nothing was said before it closed.';
  } else {
    title = 'Nothing has been said yet.';
    detail = 'Messages will stream in here as each agent takes the floor.';
  }
  return (
    <div
      data-testid="transcript-empty"
      className="flex h-full flex-col items-center justify-center gap-1 px-6 py-10 text-center"
    >
      <p className="text-sm text-muted">{title}</p>
      <p className="text-xs text-faint">{detail}</p>
    </div>
  );
}

/* ------------------------------------------------------------------------ icons */

function ChevronIcon({ direction }: { direction: 'left' | 'right' | 'down' }) {
  const d = { left: 'M10 3 5 8l5 5', right: 'm6 3 5 5-5 5', down: 'm3 6 5 5 5-5' }[direction];
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}
