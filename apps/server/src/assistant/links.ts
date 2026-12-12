import type { SessionMode } from '@aether/shared';

/**
 * Paths the assistant quotes to the user. Web paths are relative to the web app; export
 * paths are API paths (the web client prefixes its API base URL).
 */
export const appLinks = {
  councils: () => '/councils',
  council: (councilId: string) => `/councils/${councilId}`,
  councilEditor: (councilId: string) => `/councils/${councilId}/edit`,
  session: (sessionId: string) => `/sessions/${sessionId}`,
  replay: (sessionId: string) => `/sessions/${sessionId}/replay`,
  exportFile: (sessionId: string, format: 'json' | 'md' | 'html') =>
    `/api/sessions/${sessionId}/export?format=${format}`,
} as const;

/** How modes read in replies: "a debate", "a goal plan". */
export const MODE_LABELS: Record<SessionMode, string> = {
  problem: 'Problem Analysis',
  debate: 'Open Debate',
  goal: 'Goal & Execution Plan',
};
