import { describe, expect, it } from 'vitest';
import { findPresetCouncil } from '../presets/index.js';
import { createEventFactory } from '../testing/index.js';
import {
  SESSION_ARCHIVE_FORMAT,
  SESSION_ARCHIVE_VERSION,
  SessionArchiveSchema,
  parseSessionArchive,
} from './session-archive.js';

function sampleArchive() {
  const f = createEventFactory('session-a');
  const council = findPresetCouncil('strategy-council')!;
  const events = [
    f.emit('session:started', {
      mode: 'debate',
      prompt: 'Should we ship?',
      council,
      seed: 7,
      provider: { kind: 'mock' },
    }),
    f.emit('session:phase', { phase: 'round' }),
    f.emit('session:phase', { phase: 'awaiting_user' }),
  ];
  return {
    format: SESSION_ARCHIVE_FORMAT,
    version: SESSION_ARCHIVE_VERSION,
    exportedAt: '2026-12-12T10:05:00.000Z',
    session: {
      id: 'session-a',
      mode: 'debate',
      prompt: 'Should we ship?',
      seed: 7,
      startedAt: events[0]!.ts,
      status: 'closed',
      provider: { kind: 'mock' },
      councilId: council.id,
      councilName: council.name,
    },
    events,
  };
}

describe('session archive', () => {
  it('accepts a well-formed archive and round-trips it through JSON', () => {
    const archive = sampleArchive();
    expect(SessionArchiveSchema.safeParse(archive).success).toBe(true);
    const parsed = parseSessionArchive(JSON.stringify(archive));
    expect(parsed.events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(parsed.session.councilName).toBe(archive.session.councilName);
  });

  it('reports text that is not JSON', () => {
    expect(() => parseSessionArchive('{nope')).toThrow(/not valid JSON/);
  });

  it('rejects a foreign format or a future version', () => {
    const archive = sampleArchive();
    expect(() => parseSessionArchive(JSON.stringify({ ...archive, format: 'x' }))).toThrow(
      /^Invalid session archive: format/,
    );
    expect(() => parseSessionArchive(JSON.stringify({ ...archive, version: 4 }))).toThrow(
      /version/,
    );
  });

  it('still reads version 1 and 2 archives (made before the Head of Council and sources)', () => {
    expect(SESSION_ARCHIVE_VERSION).toBe(3);
    for (const version of [1, 2]) {
      const archive = { ...sampleArchive(), version };
      expect(parseSessionArchive(JSON.stringify(archive)).version).toBe(version);
    }
  });

  it('requires session:started first, one session id and increasing seq', () => {
    const archive = sampleArchive();
    const [a, b, c] = archive.events;
    expect(() => parseSessionArchive(JSON.stringify({ ...archive, events: [b, a, c] }))).toThrow(
      /events\.0\.type: The first event must be session:started/,
    );
    const foreign = { ...c!, sessionId: 'session-b' };
    expect(() =>
      parseSessionArchive(JSON.stringify({ ...archive, events: [a, b, foreign] })),
    ).toThrow(/events\.2\.sessionId/);
    const repeated = { ...c!, seq: 2 };
    expect(() =>
      parseSessionArchive(JSON.stringify({ ...archive, events: [a, b, repeated] })),
    ).toThrow(/events\.2\.seq: seq 2 is not greater than 2/);
  });

  it('rejects a log with missing events', () => {
    const archive = sampleArchive();
    const [a, , c] = archive.events;
    expect(() => parseSessionArchive(JSON.stringify({ ...archive, events: [a, c] }))).toThrow(
      /events\.1\.seq: seq 3 skips 2; events are missing/,
    );
  });

  it('rejects a header that disagrees with session:started', () => {
    const archive = sampleArchive();
    const edited = { ...archive, session: { ...archive.session, prompt: 'Something else' } };
    expect(() => parseSessionArchive(JSON.stringify(edited))).toThrow(
      /session\.prompt: Does not match the session:started event/,
    );
    const reseeded = { ...archive, session: { ...archive.session, seed: 8 } };
    expect(() => parseSessionArchive(JSON.stringify(reseeded))).toThrow(/session\.seed/);
  });

  it('rejects an empty log and unknown keys', () => {
    const archive = sampleArchive();
    expect(() => parseSessionArchive(JSON.stringify({ ...archive, events: [] }))).toThrow(
      /at least the session:started event/,
    );
    expect(() => parseSessionArchive(JSON.stringify({ ...archive, extra: true }))).toThrow();
  });

  it('caps the number of issues it lists', () => {
    const archive = sampleArchive();
    const events = archive.events.map((e) => ({ ...e, sessionId: 'other' }));
    const bad = { ...archive, events: [...events, ...events, ...events] };
    expect(() => parseSessionArchive(JSON.stringify(bad))).toThrow(/\(\+\d+ more\)$/);
  });
});
