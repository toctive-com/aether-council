import { CouncilEventSchema, PROVIDER_KINDS, SESSION_MODES, SessionIdSchema } from '@aether/shared';
import { z } from 'zod';
import type { ExportInput } from './index.js';

export const SESSION_ARCHIVE_FORMAT = 'aether-council-session';
export const SESSION_ARCHIVE_VERSION = 1;

/**
 * A re-loadable session archive: the session's identity plus its full event log, which is the
 * source of truth for replay (`reduceEvents(archive.events)` rebuilds the view).
 */
export const SessionArchiveSchema = z
  .strictObject({
    format: z.literal(SESSION_ARCHIVE_FORMAT),
    version: z.literal(SESSION_ARCHIVE_VERSION),
    exportedAt: z.iso.datetime(),
    session: z.strictObject({
      id: SessionIdSchema,
      mode: z.enum(SESSION_MODES),
      prompt: z.string().min(1),
      seed: z.int().min(0),
      startedAt: z.iso.datetime(),
      status: z.string().min(1),
      provider: z.strictObject({
        kind: z.enum(PROVIDER_KINDS),
        councilModel: z.string().optional(),
        subAgentModel: z.string().optional(),
      }),
      councilId: z.string().min(1),
      councilName: z.string().min(1),
    }),
    events: z
      .array(CouncilEventSchema)
      .min(1, 'An archive needs at least the session:started event'),
  })
  .superRefine((archive, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    const [first] = archive.events;
    if (first && first.type !== 'session:started') {
      issue(['events', 0, 'type'], 'The first event must be session:started');
    }
    let previousSeq = 0;
    archive.events.forEach((event, i) => {
      if (event.sessionId !== archive.session.id) {
        issue(['events', i, 'sessionId'], `Event belongs to session "${event.sessionId}"`);
      }
      if (event.seq <= previousSeq) {
        issue(['events', i, 'seq'], `seq ${event.seq} is not greater than ${previousSeq}`);
      }
      previousSeq = event.seq;
    });
  });

export type SessionArchive = z.infer<typeof SessionArchiveSchema>;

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

const MAX_REPORTED_ISSUES = 5;

/** Parses archive text, throwing an Error that names the first offending fields. */
export function parseSessionArchive(text: string): SessionArchive {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown parse error';
    throw new Error(`Invalid session archive: not valid JSON (${reason})`, { cause: error });
  }
  const result = SessionArchiveSchema.safeParse(raw);
  if (result.success) return result.data;
  const issues = result.error.issues;
  const listed = issues
    .slice(0, MAX_REPORTED_ISSUES)
    .map((i) => `${i.path.length > 0 ? i.path.map(String).join('.') : '(root)'}: ${i.message}`);
  const more =
    issues.length > MAX_REPORTED_ISSUES ? ` (+${issues.length - MAX_REPORTED_ISSUES} more)` : '';
  throw new Error(`Invalid session archive: ${listed.join('; ')}${more}`);
}
