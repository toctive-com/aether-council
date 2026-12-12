import { describe, expect, it } from 'vitest';
import { DEMO_COMMANDS, DEMO_COMMAND_PLACEHOLDERS, demoExamples } from './demo-commands.js';

describe('demo commands', () => {
  it('lists each intent once, with at least one unique, trimmed example', () => {
    const intents = DEMO_COMMANDS.map((c) => c.intent);
    expect(new Set(intents).size).toBe(intents.length);
    const examples = DEMO_COMMANDS.flatMap((c) => c.examples);
    expect(new Set(examples).size).toBe(examples.length);
    for (const command of DEMO_COMMANDS) {
      expect(command.examples.length, command.intent).toBeGreaterThan(0);
      for (const example of command.examples) expect(example).toBe(example.trim());
    }
  });

  it('explains every placeholder the examples use', () => {
    const used = new Set(
      DEMO_COMMANDS.flatMap((c) => c.examples.flatMap((e) => e.match(/\b[A-Z]\b/g) ?? [])),
    );
    for (const letter of used) expect(DEMO_COMMAND_PLACEHOLDERS, letter).toContain(letter);
  });

  it('looks examples up by intent', () => {
    expect(demoExamples('rename_council')).toEqual(['rename X to Z']);
    expect(demoExamples('help')).toEqual(['help']);
  });
});
