import type { CouncilConfigInput } from '../schema/council.js';

/** Product design council: research, interaction, visual, accessibility, content and design systems. */
export const designCouncil = {
  schemaVersion: 1,
  id: 'design-council',
  name: 'Design Council',
  description:
    'Critiques product and interface designs. Each member owns one design discipline and defers the rest.',
  agents: [
    {
      id: 'ux-research',
      name: 'UX Research',
      roleTitle: 'Research Lead',
      color: '#3fb5d6',
      avatar: { shape: 'orb' },
      scope: {
        summary: 'User needs, evidence quality, personas and usability findings.',
        in: [
          {
            tag: 'research.user-needs',
            label: 'User needs',
            signals: ['user need', 'pain point', 'job to be done', 'motivation', 'goal', 'context'],
          },
          {
            tag: 'research.evidence',
            label: 'Evidence quality',
            signals: ['data', 'survey', 'interview', 'analytics', 'evidence', 'sample size'],
          },
          {
            tag: 'research.personas',
            label: 'Personas & segments',
            signals: ['persona', 'segment', 'audience', 'novice', 'expert', 'demographic'],
          },
          {
            tag: 'research.usability',
            label: 'Usability testing',
            signals: [
              'usability',
              'task success',
              'confusion',
              'test session',
              'friction',
              'drop-off',
            ],
          },
        ],
        out: [
          { topic: 'Visual styling decisions', deferTo: 'visual' },
          { topic: 'Wording of labels and messages', deferTo: 'content' },
        ],
      },
      watches: ['ixd.flows', 'content.clarity'],
      subAgents: [
        {
          id: 'interview-synthesizer',
          name: 'Interview Synthesizer',
          task: 'Cluster what users said into needs, and note how strong the evidence is.',
          kind: 'draft',
          scopeTags: ['research.user-needs', 'research.evidence'],
        },
        {
          id: 'persona-checker',
          name: 'Persona Checker',
          task: 'Check which personas the design serves and which it leaves out.',
          kind: 'check',
          scopeTags: ['research.personas'],
        },
        {
          id: 'usability-test-planner',
          name: 'Usability Test Planner',
          task: 'Draft the tasks and success measures for a quick usability test.',
          kind: 'draft',
          scopeTags: ['research.usability'],
        },
      ],
    },
    {
      id: 'interaction',
      name: 'Interaction Design',
      roleTitle: 'Interaction Designer',
      color: '#7c8cff',
      avatar: { shape: 'helix' },
      scope: {
        summary: 'Flows, navigation, UI states and feedback.',
        in: [
          {
            tag: 'ixd.flows',
            label: 'User flows',
            signals: ['flow', 'step', 'wizard', 'checkout', 'onboarding', 'journey'],
          },
          {
            tag: 'ixd.navigation',
            label: 'Navigation & IA',
            signals: [
              'navigation',
              'menu',
              'information architecture',
              'tab',
              'breadcrumb',
              'sitemap',
            ],
          },
          {
            tag: 'ixd.states',
            label: 'UI states',
            signals: [
              'empty state',
              'loading',
              'error state',
              'disabled',
              'skeleton',
              'success state',
            ],
          },
          {
            tag: 'ixd.feedback',
            label: 'Feedback & micro-interactions',
            signals: ['feedback', 'animation', 'hover', 'toast', 'confirmation', 'undo'],
          },
        ],
        out: [
          { topic: 'Colour and typography', deferTo: 'visual' },
          { topic: 'Assistive technology support', deferTo: 'accessibility' },
        ],
      },
      watches: ['research.usability', 'a11y.keyboard', 'system.components'],
      subAgents: [
        {
          id: 'flow-mapper',
          name: 'Flow Mapper',
          task: 'Map every path through the flow, including back-tracking and exits.',
          kind: 'draft',
          scopeTags: ['ixd.flows', 'ixd.navigation'],
        },
        {
          id: 'state-coverage-auditor',
          name: 'State Coverage Auditor',
          task: 'Check that every screen defines empty, loading, error and success states.',
          kind: 'check',
          scopeTags: ['ixd.states'],
        },
        {
          id: 'microinteraction-critic',
          name: 'Micro-interaction Critic',
          task: 'Review feedback timing, affordances and undo for each action.',
          kind: 'check',
          scopeTags: ['ixd.feedback'],
        },
      ],
    },
    {
      id: 'visual',
      name: 'Visual Design',
      roleTitle: 'Visual Designer',
      color: '#f472b6',
      avatar: { shape: 'crown' },
      scope: {
        summary: 'Visual hierarchy, colour, typography and brand expression.',
        in: [
          {
            tag: 'visual.hierarchy',
            label: 'Visual hierarchy',
            signals: ['hierarchy', 'layout', 'whitespace', 'grid', 'emphasis', 'alignment'],
          },
          {
            tag: 'visual.color',
            label: 'Colour',
            signals: ['color', 'colour', 'palette', 'dark mode', 'accent', 'gradient'],
          },
          {
            tag: 'visual.typography',
            label: 'Typography',
            signals: ['font', 'typeface', 'type scale', 'heading', 'line height', 'typography'],
          },
          {
            tag: 'visual.brand',
            label: 'Brand expression',
            signals: ['brand', 'logo', 'illustration', 'tone', 'imagery', 'style'],
          },
        ],
        out: [
          { topic: 'Contrast compliance', deferTo: 'accessibility' },
          { topic: 'Reusable component structure', deferTo: 'design-systems' },
        ],
      },
      watches: ['a11y.contrast', 'system.tokens'],
      subAgents: [
        {
          id: 'hierarchy-critic',
          name: 'Hierarchy Critic',
          task: 'Check that the most important element on each screen reads first.',
          kind: 'check',
          scopeTags: ['visual.hierarchy'],
        },
        {
          id: 'palette-checker',
          name: 'Palette Checker',
          task: 'Review colour roles, harmony and theme parity.',
          kind: 'check',
          scopeTags: ['visual.color', 'visual.typography'],
        },
        {
          id: 'brand-consistency-reviewer',
          name: 'Brand Consistency Reviewer',
          task: 'Compare the design against the brand guidelines.',
          kind: 'check',
          scopeTags: ['visual.brand'],
        },
      ],
    },
    {
      id: 'accessibility',
      name: 'Accessibility',
      roleTitle: 'Accessibility Specialist',
      color: '#22c55e',
      avatar: { shape: 'ring' },
      scope: {
        summary: 'Contrast, keyboard access, screen readers and motion sensitivity.',
        in: [
          {
            tag: 'a11y.contrast',
            label: 'Contrast',
            signals: ['contrast', 'wcag', 'low vision', 'legibility', 'color blind', 'readability'],
          },
          {
            tag: 'a11y.keyboard',
            label: 'Keyboard access',
            signals: ['keyboard', 'focus', 'tab order', 'shortcut', 'focus trap', 'skip link'],
          },
          {
            tag: 'a11y.screen-reader',
            label: 'Screen readers',
            signals: ['screen reader', 'aria', 'alt text', 'label', 'landmark', 'announce'],
          },
          {
            tag: 'a11y.motion',
            label: 'Motion & sensory',
            signals: [
              'motion',
              'animation',
              'reduced motion',
              'flashing',
              'autoplay',
              'vestibular',
            ],
          },
        ],
        out: [
          { topic: 'Brand colour choices', deferTo: 'visual' },
          { topic: 'Flow structure', deferTo: 'interaction' },
        ],
      },
      watches: ['visual.color', 'ixd.feedback', 'content.labels'],
      subAgents: [
        {
          id: 'contrast-auditor',
          name: 'Contrast Auditor',
          task: 'Measure text and control contrast against WCAG 2.2 AA.',
          kind: 'check',
          scopeTags: ['a11y.contrast'],
        },
        {
          id: 'keyboard-path-tester',
          name: 'Keyboard Path Tester',
          task: 'Walk every flow by keyboard only and note traps or invisible focus.',
          kind: 'simulation',
          scopeTags: ['a11y.keyboard', 'a11y.motion'],
        },
        {
          id: 'aria-reviewer',
          name: 'ARIA Reviewer',
          task: 'Check names, roles and live-region announcements for assistive technology.',
          kind: 'check',
          scopeTags: ['a11y.screen-reader'],
        },
      ],
    },
    {
      id: 'content',
      name: 'Content & UX Writing',
      roleTitle: 'Content Designer',
      color: '#eab308',
      avatar: { shape: 'prism' },
      scope: {
        summary: 'Voice, clarity, labels and error messages.',
        in: [
          {
            tag: 'content.voice',
            label: 'Voice & tone',
            signals: ['voice', 'tone', 'copy', 'microcopy', 'friendly', 'formal'],
          },
          {
            tag: 'content.clarity',
            label: 'Clarity',
            signals: ['clear', 'jargon', 'plain language', 'confusing', 'wordy', 'reading level'],
          },
          {
            tag: 'content.labels',
            label: 'Labels & CTAs',
            signals: ['label', 'button text', 'cta', 'heading', 'call to action', 'placeholder'],
          },
          {
            tag: 'content.errors',
            label: 'Error messages',
            signals: [
              'error message',
              'validation message',
              'warning',
              'help text',
              'failed',
              'try again',
            ],
          },
        ],
        out: [
          { topic: 'Layout and visual weight of text', deferTo: 'visual' },
          { topic: 'Whether users need the feature', deferTo: 'ux-research' },
        ],
      },
      watches: ['ixd.states', 'a11y.screen-reader'],
      subAgents: [
        {
          id: 'plain-language-editor',
          name: 'Plain Language Editor',
          task: 'Rewrite unclear passages in plain language and flag jargon.',
          kind: 'draft',
          scopeTags: ['content.clarity', 'content.voice'],
        },
        {
          id: 'label-auditor',
          name: 'Label Auditor',
          task: 'Check that every control says exactly what it does.',
          kind: 'check',
          scopeTags: ['content.labels'],
        },
        {
          id: 'error-message-writer',
          name: 'Error Message Writer',
          task: 'Draft error messages that say what went wrong and how to fix it.',
          kind: 'draft',
          scopeTags: ['content.errors'],
        },
      ],
    },
    {
      id: 'design-systems',
      name: 'Design Systems',
      roleTitle: 'Design Systems Lead',
      color: '#94a3b8',
      avatar: { shape: 'lattice' },
      scope: {
        summary: 'Components, tokens, consistency and system governance.',
        in: [
          {
            tag: 'system.components',
            label: 'Components',
            signals: ['component', 'variant', 'pattern library', 'button', 'modal', 'card'],
          },
          {
            tag: 'system.tokens',
            label: 'Design tokens',
            signals: ['token', 'spacing scale', 'radius', 'theme', 'variable', 'elevation'],
          },
          {
            tag: 'system.consistency',
            label: 'Consistency',
            signals: ['consistent', 'inconsistent', 'one-off', 'drift', 'duplicate', 'custom'],
          },
          {
            tag: 'system.governance',
            label: 'Governance',
            signals: [
              'contribution',
              'versioning',
              'deprecation',
              'adoption',
              'documentation',
              'ownership',
            ],
          },
        ],
        out: [
          { topic: 'Brand direction', deferTo: 'visual' },
          { topic: 'Interaction behaviour of new flows', deferTo: 'interaction' },
        ],
      },
      watches: ['visual.brand', 'ixd.feedback'],
      subAgents: [
        {
          id: 'component-inventory-keeper',
          name: 'Component Inventory Keeper',
          task: 'Match each UI element to an existing component or flag it as new.',
          kind: 'check',
          scopeTags: ['system.components', 'system.governance'],
        },
        {
          id: 'token-auditor',
          name: 'Token Auditor',
          task: 'Find hard-coded values that should be design tokens.',
          kind: 'check',
          scopeTags: ['system.tokens'],
        },
        {
          id: 'drift-detector',
          name: 'Drift Detector',
          task: 'Spot one-off variants that drift from the system.',
          kind: 'check',
          scopeTags: ['system.consistency'],
        },
      ],
    },
  ],
} as const satisfies CouncilConfigInput;
