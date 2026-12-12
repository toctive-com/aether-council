import type { AssistantBrainKind, AssistantPageContext } from '@aether/shared';

/**
 * Commands the demo-mode interpreter understands (mirrors the server's `RULE_PHRASES`
 * examples). X is a council, Y a member, S a sub-agent, P a prompt.
 */
export const DEMO_COMMANDS: readonly string[] = [
  'help',
  'list councils',
  'list sessions',
  "show council X · what's in X",
  'create a council called X with members A, B and C',
  'add a member Y to X with sub-agents A and B',
  'add sub-agent S to Y in X',
  'remove sub-agent S from Y in X',
  'remove Y from X',
  'rename X to Z',
  'delete council X',
  'start a debate with X about P',
  'what is spotlight? · how do exports work?',
];

/** Conversation starters for the empty state, tuned to the brain and the current page. */
export function suggestionsFor(
  brain: AssistantBrainKind | null,
  context: AssistantPageContext,
): string[] {
  const demo = brain !== 'llm';
  if (context.councilId !== undefined) {
    return demo
      ? [
          "what's in this council",
          'add a member Compliance to this council',
          'start a debate with this council about our pricing',
          'what is spotlight?',
        ]
      : [
          'Who is on this council, and what does each member own?',
          'Add a Compliance member to this council',
          'Start a debate with this council about our pricing',
          'How does cross-examination work?',
        ];
  }
  if (context.sessionId !== undefined) {
    return demo
      ? ['list sessions', 'how do exports work?', 'what is spotlight?', 'list councils']
      : [
          'Show my recent sessions',
          'How do I export this session?',
          'What is a 1-on-1 spotlight?',
          'Which councils do I have?',
        ];
  }
  return demo
    ? [
        'list councils',
        'create a council called Launch Review with members Legal, Security and Marketing',
        'list sessions',
        'what is spotlight?',
      ]
    : [
        'Design a council to review product launches',
        'Which councils do I have?',
        'Show my recent sessions',
        'How do deferrals work?',
      ];
}
