import { useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import { AssistantPanel } from './AssistantPanel';
import { useAssistantStore } from './assistant-store';
import {
  ASSISTANT_BUTTON_ID,
  ASSISTANT_COMPOSER_ID,
  ASSISTANT_PANEL_ID,
  focusById,
} from './dom-ids';
import { isAssistantPath } from './page-context';

/** Ctrl+K (⌘K on a Mac), also from inside text fields. */
const isShortcut = (event: KeyboardEvent) =>
  event.key.toLowerCase() === 'k' &&
  (event.ctrlKey || event.metaKey) &&
  !event.altKey &&
  !event.shiftKey;

/**
 * Mounted once at the root: renders the side panel when it is open (never on the full
 * assistant page), owns the keyboard shortcut, and remembers the last page outside the
 * assistant page for "Open in panel".
 */
export function AssistantHost() {
  const open = useAssistantStore((s) => s.open);
  const setReturnPath = useAssistantStore((s) => s.setReturnPath);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const href = useRouterState({ select: (s) => s.location.href });
  const onPage = isAssistantPath(pathname);

  useEffect(() => {
    if (!onPage) setReturnPath(href);
  }, [onPage, href, setReturnPath]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isShortcut(event)) return;
      event.preventDefault();
      if (isAssistantPath(window.location.pathname)) {
        focusById(ASSISTANT_COMPOSER_ID);
        return;
      }
      const { open: isOpen, setOpen } = useAssistantStore.getState();
      const panel = document.getElementById(ASSISTANT_PANEL_ID);
      if (!isOpen) {
        setOpen(true);
      } else if (panel && !panel.contains(document.activeElement)) {
        // Open but focus is on the page: go to the conversation instead of closing.
        focusById(ASSISTANT_COMPOSER_ID);
      } else {
        setOpen(false);
        focusById(ASSISTANT_BUTTON_ID);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return open && !onPage ? <AssistantPanel /> : null;
}
