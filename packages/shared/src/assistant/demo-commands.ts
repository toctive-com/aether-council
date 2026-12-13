/**
 * The commands the assistant understands in demo mode (no LLM provider configured), as
 * data. This is the one canonical list: the server's rule interpreter attaches its patterns
 * to these intents (and its tests check every example matches its own intent), its help
 * reply lists them, and the web shows them in the demo-mode badge. Patterns stay on the
 * server; only the words people read live here.
 *
 * Placeholders: see {@link DEMO_COMMAND_PLACEHOLDERS}.
 */

export interface DemoCommand {
  readonly intent: string;
  /** Canonical phrasings, most typical first. */
  readonly examples: readonly string[];
}

export const DEMO_COMMANDS = [
  { intent: 'help', examples: ['help'] },
  { intent: 'list_councils', examples: ['list councils', 'show councils'] },
  { intent: 'list_sessions', examples: ['list sessions', 'recent sessions'] },
  { intent: 'list_models', examples: ['list models', 'list models matching haiku'] },
  { intent: 'show_council', examples: ['show council X', "what's in X"] },
  { intent: 'create_council', examples: ['create a council called X with members A, B and C'] },
  { intent: 'add_sub_agent', examples: ['add sub-agent S to Y in X'] },
  {
    intent: 'add_member',
    examples: ['add a member Y to X with sub-agents A and B', 'add member Y to X'],
  },
  { intent: 'remove_sub_agent', examples: ['remove sub-agent S from Y in X'] },
  { intent: 'remove_member', examples: ['remove Y from X'] },
  { intent: 'rename_council', examples: ['rename X to Z'] },
  {
    intent: 'set_model',
    examples: [
      'use model M for X',
      'use model M for sub-agents in X',
      'use model M for Y in X',
      'use model M for the head of X',
      'use model default for X',
    ],
  },
  {
    intent: 'set_web_search',
    examples: [
      'turn on web search for X',
      'let members search the web in X',
      'turn off web search for X',
    ],
  },
  { intent: 'delete_council', examples: ['delete council X'] },
  {
    intent: 'start_session',
    examples: [
      'start a debate with X about P',
      'start a problem session with X about P',
      'debate P with X',
    ],
  },
  {
    intent: 'explain',
    examples: ['what is spotlight?', 'how do exports work?', 'explain deferrals'],
  },
] as const satisfies readonly DemoCommand[];

export type DemoIntent = (typeof DEMO_COMMANDS)[number]['intent'];

/** What the capital letters in the examples stand for. */
export const DEMO_COMMAND_PLACEHOLDERS =
  'X is a council, Y a member, Z a new name, S a sub-agent, A/B/C names, P a prompt, M a model id such as anthropic/claude-haiku-5.5 ("default" inherits)';

/** The examples for one intent. */
export function demoExamples(intent: DemoIntent): readonly string[] {
  return DEMO_COMMANDS.find((c) => c.intent === intent)?.examples ?? [];
}
