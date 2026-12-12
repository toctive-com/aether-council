import type { CouncilEvent, SessionView } from '@aether/shared';

/** Everything a renderer needs. Renderers are pure: the same input always yields the same output. */
export interface ExportInput {
  /** Reduced session state. */
  view: SessionView;
  /** Full event log, in seq order. */
  events: readonly CouncilEvent[];
  /** ISO timestamp of the export, injected so renderers never read the clock. */
  exportedAt: string;
  /** Session lifecycle status, e.g. `awaiting_user`, `closed`, `interrupted`. */
  status: string;
}

export {
  SESSION_ARCHIVE_FORMAT,
  SESSION_ARCHIVE_VERSION,
  SessionArchiveSchema,
  parseSessionArchive,
  type SessionArchive,
} from '@aether/shared';
export { buildSessionArchive, renderJsonExport } from './json.js';
export { MODE_LABELS, TURN_KIND_LABELS, exportTitle, renderMarkdownReport } from './markdown.js';
export { buildHtmlPayload, renderHtmlTranscript, type HtmlPayload } from './html.js';
