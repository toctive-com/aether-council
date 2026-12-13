import { z } from 'zod';
import { CouncilEventSchema, PROVIDER_KINDS, SESSION_MODES } from '../events/protocol.js';
import { SessionIdSchema } from '../schema/ids.js';

export const SESSION_ARCHIVE_FORMAT = 'aether-council-session';
/**
 * Version 2 added the Head of Council's events; version 3 added sources (links read and web
 * search results). Older files (without them) still load.
 */
export const SESSION_ARCHIVE_VERSION = 3;
const READABLE_ARCHIVE_VERSIONS = [1, 2, 3] as const;

/**
 * A re-loadable session archive: the session's identity plus its full event log, which is the
 * source of truth for replay (`reduceEvents(archive.events)` rebuilds the view).
 */
export const SessionArchiveSchema = z
  .strictObject({
    format: z.literal(SESSION_ARCHIVE_FORMAT),
    version: z.union(READABLE_ARCHIVE_VERSIONS.map((v) => z.literal(v))),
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
        headModel: z.string().optional(),
        webSearch: z.enum(['sub_agents', 'everyone']).optional(),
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
    if (first?.type === 'session:started') {
      // The header is a summary of the first event; a mismatch means the file was edited.
      const started = first.payload;
      const header = archive.session;
      const expected: [keyof typeof header, unknown, unknown][] = [
        ['mode', header.mode, started.mode],
        ['prompt', header.prompt, started.prompt],
        ['seed', header.seed, started.seed],
        ['councilId', header.councilId, started.council.id],
        ['councilName', header.councilName, started.council.name],
        ['startedAt', header.startedAt, first.ts],
      ];
      for (const [field, actual, want] of expected) {
        if (actual !== want) issue(['session', field], 'Does not match the session:started event');
      }
    }
    // The stored log is gapless from seq 1, so anything else is a truncated or spliced file.
    let previousSeq = 0;
    archive.events.forEach((event, i) => {
      if (event.sessionId !== archive.session.id) {
        issue(['events', i, 'sessionId'], `Event belongs to session "${event.sessionId}"`);
      }
      if (event.seq <= previousSeq) {
        issue(['events', i, 'seq'], `seq ${event.seq} is not greater than ${previousSeq}`);
      } else if (event.seq !== previousSeq + 1) {
        issue(
          ['events', i, 'seq'],
          `seq ${event.seq} skips ${previousSeq + 1}; events are missing`,
        );
      }
      previousSeq = event.seq;
    });
  });

export type SessionArchive = z.infer<typeof SessionArchiveSchema>;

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
