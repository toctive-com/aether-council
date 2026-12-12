import { Link } from '@tanstack/react-router';
import { useEffect, useId, type KeyboardEvent } from 'react';
import { AssistantIcon } from './AssistantIcon';
import { useAssistantStore } from './assistant-store';
import { BrainBadge } from './BrainBadge';
import { ConversationView } from './ConversationView';
import {
  ASSISTANT_BUTTON_ID,
  ASSISTANT_COMPOSER_ID,
  ASSISTANT_PANEL_ID,
  focusById,
} from './dom-ids';

/** Below this width the panel covers the page, so following a link closes it. */
const PHONE_QUERY = '(max-width: 639px)';

const isPhone = () =>
  typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;

/**
 * The assistant as a non-modal side panel over the page: the page behind stays usable, so
 * focus is not trapped. Opening focuses the composer; Escape closes it and returns focus to
 * the header button. Full width on phones.
 */
export function AssistantPanel() {
  const titleId = useId();
  const status = useAssistantStore((s) => s.status);
  const sending = useAssistantStore((s) => s.sending);
  const conversationId = useAssistantStore((s) => s.conversationId);
  const pending = useAssistantStore((s) => s.pending);
  const init = useAssistantStore((s) => s.init);
  const setOpen = useAssistantStore((s) => s.setOpen);
  const newConversation = useAssistantStore((s) => s.newConversation);

  useEffect(() => {
    focusById(ASSISTANT_COMPOSER_ID);
    void init();
  }, [init]);

  const close = () => {
    setOpen(false);
    focusById(ASSISTANT_BUTTON_ID);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    close();
  };

  const startNew = () => {
    newConversation();
    focusById(ASSISTANT_COMPOSER_ID);
  };

  return (
    <div
      id={ASSISTANT_PANEL_ID}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid="assistant-panel"
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-panel-solid shadow-[var(--shadow-panel)] sm:inset-y-2 sm:right-2 sm:left-auto sm:w-[26rem] sm:rounded-[var(--radius-panel)] sm:border sm:border-line"
    >
      <div className="flex flex-col gap-2 border-b border-line px-3 pt-2.5 pb-2">
        <div className="flex items-center gap-2">
          <AssistantIcon className="size-4 text-accent" />
          <h2 id={titleId} className="font-display text-sm font-semibold tracking-wide text-ink">
            Assistant
          </h2>
          <BrainBadge status={status} />
          <button
            type="button"
            onClick={close}
            aria-label="Close assistant"
            title="Close (Esc)"
            className="ml-auto flex size-8 items-center justify-center rounded-md text-muted hover:bg-panel-raised hover:text-ink"
          >
            <svg
              aria-hidden
              viewBox="0 0 16 16"
              className="size-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            >
              <path d="m4 4 8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={startNew}
            disabled={sending || (conversationId === null && pending === null)}
            className="rounded-md border border-line px-2 py-1 text-muted hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
          >
            New conversation
          </button>
          <Link
            to="/assistant"
            onClick={() => setOpen(false)}
            className="ml-auto rounded-md px-2 py-1 text-muted hover:bg-panel-raised hover:text-ink"
          >
            Open full page
          </Link>
        </div>
      </div>
      <ConversationView
        onNavigate={() => {
          if (isPhone()) setOpen(false);
        }}
      />
    </div>
  );
}
