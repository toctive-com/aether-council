import { AssistantIcon } from './AssistantIcon';
import { useAssistantStore } from './assistant-store';
import {
  ASSISTANT_BUTTON_ID,
  ASSISTANT_COMPOSER_ID,
  ASSISTANT_PANEL_ID,
  ASSISTANT_SHORTCUT_LABEL,
  focusById,
} from './dom-ids';
import { useOnAssistantPage } from './page-context';

/** Header button that opens and closes the assistant panel (not offered on the full page). */
export function AssistantButton() {
  const open = useAssistantStore((s) => s.open);
  const setOpen = useAssistantStore((s) => s.setOpen);
  const onPage = useOnAssistantPage();
  if (onPage) return null;

  return (
    <button
      type="button"
      id={ASSISTANT_BUTTON_ID}
      aria-expanded={open}
      // Only reference the panel while it exists.
      aria-controls={open ? ASSISTANT_PANEL_ID : undefined}
      aria-keyshortcuts="Control+K Meta+K"
      title={`Assistant (${ASSISTANT_SHORTCUT_LABEL})`}
      data-testid="assistant-button"
      onClick={() => {
        if (open) {
          setOpen(false);
        } else {
          setOpen(true);
          // The panel focuses its composer when it mounts; this covers a re-click while open.
          focusById(ASSISTANT_COMPOSER_ID);
        }
      }}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${
        open
          ? 'border-accent-strong bg-accent-soft text-ink'
          : 'border-line text-muted hover:border-line-strong hover:text-ink'
      }`}
    >
      <AssistantIcon className="size-3.5" />
      <span className="sr-only sm:not-sr-only">Assistant</span>
    </button>
  );
}
