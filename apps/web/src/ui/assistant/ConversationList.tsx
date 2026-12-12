import type { AssistantConversationSummary } from '@aether/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { relativeTime } from './relative-time';

export interface ConversationListProps {
  /** Newest first; null while loading. */
  conversations: readonly AssistantConversationSummary[] | null;
  activeId: string | null;
  /** Starting a new conversation is pointless while the current one is already empty. */
  canStartNew: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  /** Resolves true once deleted. */
  onDelete: (id: string) => Promise<boolean>;
}

/** The full page's conversation list: start, switch, and delete (with an inline confirm). */
export function ConversationList({
  conversations,
  activeId,
  canStartNew,
  onSelect,
  onNew,
  onDelete,
}: ConversationListProps) {
  const headingId = useId();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Dates are relative to when the list was shown; exact times are in the tooltip.
  const [now] = useState(() => Date.now());
  const newRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // The confirm step takes focus, so the keyboard user lands on the safe choice.
  useEffect(() => {
    if (confirmingId !== null) cancelRef.current?.focus();
  }, [confirmingId]);

  /** Back from the confirm step: focus returns to the item's delete button. */
  const cancel = (id: string) => {
    flushSync(() => setConfirmingId(null));
    listRef.current
      ?.querySelector<HTMLButtonElement>(`[data-delete-for="${CSS.escape(id)}"]`)
      ?.focus();
  };

  const remove = async (id: string) => {
    setDeletingId(id);
    const deleted = await onDelete(id);
    setDeletingId(null);
    setConfirmingId(null);
    if (deleted) newRef.current?.focus();
  };

  return (
    <nav
      aria-labelledby={headingId}
      className="flex min-h-0 flex-col gap-2"
      data-testid="conversation-list"
    >
      <div className="flex items-center gap-2">
        <h2 id={headingId} className="text-xs font-semibold tracking-[0.14em] text-faint uppercase">
          Conversations
        </h2>
        <button
          ref={newRef}
          type="button"
          onClick={onNew}
          disabled={!canStartNew}
          aria-label="New conversation"
          title="New conversation"
          className="ml-auto rounded-md border border-line px-2 py-1 text-xs text-ink hover:border-line-strong disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span aria-hidden>+ </span>New
        </button>
      </div>
      {conversations === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : conversations.length === 0 ? (
        <p className="text-sm text-muted">No conversations yet. Your first message starts one.</p>
      ) : (
        <ul ref={listRef} className="-mx-1 flex min-h-0 flex-col gap-0.5 overflow-y-auto px-1">
          {conversations.map((c) => {
            const active = c.id === activeId;
            const confirming = c.id === confirmingId;
            return (
              <li
                key={c.id}
                data-testid="conversation-item"
                data-conversation-id={c.id}
                className={`group flex flex-col rounded-lg ${active ? 'bg-accent-soft' : 'hover:bg-panel-raised'}`}
              >
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-current={active ? 'true' : undefined}
                    onClick={() => onSelect(c.id)}
                    className="flex min-w-0 flex-1 flex-col items-start rounded-lg px-2.5 py-1.5 text-left"
                  >
                    <span className="w-full truncate text-sm text-ink">{c.title}</span>
                    <time
                      dateTime={c.updatedAt}
                      title={new Date(c.updatedAt).toLocaleString()}
                      className="text-[11px] text-faint"
                    >
                      {relativeTime(c.updatedAt, now)}
                    </time>
                  </button>
                  {!confirming && (
                    <button
                      type="button"
                      aria-label={`Delete conversation “${c.title}”`}
                      data-delete-for={c.id}
                      title="Delete conversation"
                      onClick={() => setConfirmingId(c.id)}
                      className="mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-danger/15 hover:text-danger"
                    >
                      <svg
                        aria-hidden
                        viewBox="0 0 16 16"
                        className="size-3.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
                      </svg>
                    </button>
                  )}
                </div>
                {confirming && (
                  <div
                    role="group"
                    aria-label={`Delete “${c.title}”?`}
                    onKeyDown={(e) => {
                      if (e.key !== 'Escape') return;
                      e.stopPropagation();
                      cancel(c.id);
                    }}
                    className="flex flex-wrap items-center gap-1.5 px-2.5 pb-2 text-xs"
                  >
                    <span className="text-muted">Delete this conversation?</span>
                    <button
                      type="button"
                      disabled={deletingId === c.id}
                      onClick={() => void remove(c.id)}
                      className="rounded-md bg-danger px-2 py-1 font-semibold text-hall hover:bg-danger/85 disabled:opacity-60"
                    >
                      Delete
                    </button>
                    <button
                      ref={cancelRef}
                      type="button"
                      onClick={() => cancel(c.id)}
                      className="rounded-md border border-line px-2 py-1 text-ink hover:border-line-strong"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}
