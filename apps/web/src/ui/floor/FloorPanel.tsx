import type { AgentId, CouncilIndex, PendingPing } from '@aether/shared';
import { useId } from 'react';
import { FloorComposer } from './FloorComposer';
import { RaisedHands } from './RaisedHands';

export interface FloorPanelProps {
  index: CouncilIndex;
  spotlightAgentId: AgentId | null;
  pings: readonly PendingPing[];
  /** The user may act: the round is over and the council is not answering. */
  floorOpen: boolean;
  /** The council is answering a message or invitation (raised hands can still be dismissed). */
  responding: boolean;
  /** Who is speaking right now, if anyone, for the busy line. */
  speakerId: AgentId | null;
  onSpotlight: (agentId: AgentId | null) => void;
  onSend: (text: string) => Promise<boolean>;
  onInvite: (agentId: AgentId) => void;
  onDismiss: (agentId: AgentId) => void;
  /** Whether this session reads the links in messages (passed to the composer). */
  readsLinks?: boolean | undefined;
  className?: string;
}

/**
 * The user's side of the table once the opening round is over: pick a member for a 1-on-1
 * spotlight discussion (or address the whole council), handle raised hands, and send
 * messages with `@mentions`.
 */
export function FloorPanel({
  index,
  spotlightAgentId,
  pings,
  floorOpen,
  responding,
  speakerId,
  onSpotlight,
  onSend,
  onInvite,
  onDismiss,
  readsLinks,
  className = '',
}: FloorPanelProps) {
  const id = useId();
  const spotlit = spotlightAgentId ? index.agent(spotlightAgentId) : undefined;
  const speaker = speakerId ? index.agent(speakerId) : undefined;

  return (
    <section
      aria-label="Your floor"
      data-testid="floor-panel"
      data-floor={floorOpen ? 'open' : 'busy'}
      className={`panel flex flex-col gap-3 p-3 sm:p-4 ${className}`}
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-sm font-semibold text-ink" data-testid="floor-title">
            {spotlit ? (
              <>
                <span
                  aria-hidden
                  className="mr-1.5 inline-block size-2.5 rounded-full align-middle"
                  style={{ background: spotlit.color }}
                />
                1-on-1 with {spotlit.name}
              </>
            ) : (
              'The floor is yours'
            )}
          </h2>
          <p className="text-xs text-muted" role="status">
            {floorOpen
              ? spotlit
                ? 'The rest of the council listens and raises a hand when you touch their lane.'
                : 'Address the whole council, @mention members, or spotlight one for a 1-on-1.'
              : speaker
                ? `${speaker.name} is answering…`
                : 'The council is answering…'}
          </p>
        </div>
        {spotlit ? (
          <button
            type="button"
            disabled={!floorOpen}
            onClick={() => onSpotlight(null)}
            className="rounded-md border border-line px-2.5 py-1 text-xs text-muted hover:text-ink disabled:opacity-40"
          >
            End 1-on-1
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <label htmlFor={`${id}-spotlight`} className="text-xs text-faint">
              Spotlight
            </label>
            <select
              id={`${id}-spotlight`}
              disabled={!floorOpen}
              value=""
              onChange={(e) => e.target.value && onSpotlight(e.target.value)}
              className="rounded-md border border-line bg-panel-solid px-2 py-1 text-xs text-ink disabled:opacity-40"
            >
              <option value="">Choose a member…</option>
              {index.council.agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </header>
      <RaisedHands
        index={index}
        pings={pings}
        canInvite={floorOpen}
        canDismiss={floorOpen || responding}
        onInvite={onInvite}
        onDismiss={onDismiss}
      />
      <FloorComposer
        index={index}
        spotlightAgentId={spotlightAgentId}
        enabled={floorOpen}
        onSend={onSend}
        readsLinks={readsLinks}
      />
    </section>
  );
}
