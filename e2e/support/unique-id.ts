/**
 * Unique per run, per worker and per repeat, so tests that create councils never collide with
 * one another or with what an earlier run (or `--repeat-each`) left in the test database.
 */
export const uniqueId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
