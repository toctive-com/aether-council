import { describe, expect, it } from 'vitest';
import { KNOWLEDGE, explain } from './knowledge.js';

const ids = (topic: string) => explain(topic).sections.map((s) => s.id);

describe('knowledge', () => {
  it('has unique ids and non-empty sections', () => {
    expect(new Set(KNOWLEDGE.map((s) => s.id)).size).toBe(KNOWLEDGE.length);
    for (const section of KNOWLEDGE) {
      expect(section.text.length).toBeGreaterThan(80);
      expect(section.keywords.length).toBeGreaterThan(3);
    }
  });

  it.each([
    ['What is the difference between debate and goal mode?', 'modes'],
    ['how does spotlight work', 'floor'],
    ['what do @mentions do', 'floor'],
    ['why did a member raise a hand?', 'floor'],
    ['what are sub-agents', 'sub-agents'],
    ['what does the head of council do', 'head'],
    ['can the chief summarise the session for me', 'head'],
    ['explain deferrals', 'scopes'],
    ['what are watches and lanes', 'scopes'],
    ['how many members can a council have', 'editor'],
    ['can I edit a preset council?', 'editor'],
    ['how do I download a markdown export', 'replay-export'],
    ['replay speed', 'replay-export'],
    ['what are summary citations', 'transcript'],
    ['how do I use OpenRouter instead of demo mode', 'providers'],
    ['token budget', 'providers'],
    ['how do I pick a model for a sub-agent', 'providers'],
    ['who pays for the tokens', 'providers'],
    ['how do I sign in', 'accounts'],
    ['can other people see my councils', 'accounts'],
    ['how do I clone a template', 'accounts'],
    ['switch to 2d view', 'hall'],
    ['what happens when I confirm a proposal', 'assistant'],
  ])('"%s" → %s first', (topic, id) => {
    expect(ids(topic)[0]).toBe(id);
  });

  it('returns at most two sections and nothing for unrelated or empty topics', () => {
    for (const section of KNOWLEDGE) {
      expect(explain(section.title).sections.length).toBeLessThanOrEqual(2);
    }
    expect(ids('zebra quantum')).toEqual([]);
    expect(ids('what is the')).toEqual([]);
  });
});
