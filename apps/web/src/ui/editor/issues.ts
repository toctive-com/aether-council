import type { ConfigIssue } from '@aether/shared';

/** Validation issues grouped by dotted path, for inline field errors. */
export class IssueIndex {
  private readonly byPath = new Map<string, string[]>();

  constructor(readonly issues: readonly ConfigIssue[]) {
    for (const issue of issues) {
      const list = this.byPath.get(issue.path) ?? [];
      list.push(issue.message);
      this.byPath.set(issue.path, list);
    }
  }

  /** Messages for exactly this field. */
  at(path: string): readonly string[] {
    return this.byPath.get(path) ?? [];
  }

  /** How many issues sit at or below `prefix` (e.g. one member's section). */
  countUnder(prefix: string): number {
    let n = 0;
    for (const issue of this.issues) {
      if (issue.path === prefix || issue.path.startsWith(`${prefix}.`)) n += 1;
    }
    return n;
  }
}

/** DOM id for the field at a config path, so the issue list can jump to it. */
export const fieldId = (path: string) => `field-${path.replaceAll('.', '-') || 'root'}`;

export type JsonParse = { ok: true; value: unknown } | { ok: false; message: string };

/** Parses the raw JSON tab; reports the line and column of a syntax error when it can. */
export function parseJsonText(text: string): JsonParse {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON';
    const pos = /position (\d+)/.exec(message);
    if (!pos) return { ok: false, message };
    const offset = Number(pos[1]);
    const before = text.slice(0, offset);
    const line = before.split('\n').length;
    const column = offset - before.lastIndexOf('\n');
    return {
      ok: false,
      message: `${message.replace(/ in JSON at position \d+.*$/, '')} (line ${line}, column ${column})`,
    };
  }
}
