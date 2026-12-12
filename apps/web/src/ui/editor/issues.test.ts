import { describe, expect, it } from 'vitest';
import { IssueIndex, fieldId, parseJsonText } from './issues';

describe('IssueIndex', () => {
  const index = new IssueIndex([
    { path: 'agents.0.name', message: 'Agent name is required' },
    { path: 'agents.0.scope.in.0.tag', message: 'bad tag' },
    { path: 'agents.10.id', message: 'bad id' },
    { path: '', message: 'root' },
  ]);

  it('looks up messages by exact path and counts per section', () => {
    expect(index.at('agents.0.name')).toEqual(['Agent name is required']);
    expect(index.at('agents.0')).toEqual([]);
    expect(index.countUnder('agents.0')).toBe(2);
    expect(index.countUnder('agents.1')).toBe(0); // not agents.10
  });

  it('builds stable DOM ids from paths', () => {
    expect(fieldId('agents.0.scope.in.1.tag')).toBe('field-agents-0-scope-in-1-tag');
    expect(fieldId('')).toBe('field-root');
  });
});

describe('parseJsonText', () => {
  it('parses valid JSON', () => {
    expect(parseJsonText('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
  });

  it('reports a syntax error with its line', () => {
    const result = parseJsonText('{\n  "a": 1,\n  oops\n}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/line 3/);
  });
});
