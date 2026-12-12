/**
 * Fixed element ids. Only one assistant view exists at a time (the panel is never rendered
 * on the full page), so the composer id is unique; the header button is the panel's opener.
 */
export const ASSISTANT_COMPOSER_ID = 'assistant-composer';
export const ASSISTANT_BUTTON_ID = 'assistant-toggle';
export const ASSISTANT_PANEL_ID = 'assistant-panel';

/** Shown in the button's tooltip; `aria-keyshortcuts` carries the same keys. */
export const ASSISTANT_SHORTCUT_LABEL = 'Ctrl+K or ⌘K';

export const focusById = (id: string): void => document.getElementById(id)?.focus();
