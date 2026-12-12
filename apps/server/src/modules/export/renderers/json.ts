import {
  SESSION_ARCHIVE_FORMAT,
  SESSION_ARCHIVE_VERSION,
  type SessionArchive,
} from '@aether/shared';
import type { ExportInput } from './index.js';

/** Builds the archive object (exported for callers that want the value, not the text). */
export function buildSessionArchive(input: ExportInput): SessionArchive {
  const { view } = input;
  const provider: SessionArchive['session']['provider'] = { kind: view.provider.kind };
  if (view.provider.councilModel !== undefined) provider.councilModel = view.provider.councilModel;
  if (view.provider.subAgentModel !== undefined) {
    provider.subAgentModel = view.provider.subAgentModel;
  }
  return {
    format: SESSION_ARCHIVE_FORMAT,
    version: SESSION_ARCHIVE_VERSION,
    exportedAt: input.exportedAt,
    session: {
      id: view.sessionId,
      mode: view.mode,
      prompt: view.prompt,
      seed: view.seed,
      startedAt: view.startedAt,
      status: input.status,
      provider,
      councilId: view.council.id,
      councilName: view.council.name,
    },
    events: [...input.events],
  };
}

/** Pretty-printed (2-space) archive JSON with a trailing newline. */
export function renderJsonExport(input: ExportInput): string {
  return `${JSON.stringify(buildSessionArchive(input), null, 2)}\n`;
}
