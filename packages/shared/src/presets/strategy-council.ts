import type { CouncilConfigInput } from '../schema/council.js';

/** Default roster from the product brief: six strictly scoped agents for problems, debates and goals. */
export const strategyCouncil = {
  schemaVersion: 1,
  id: 'strategy-council',
  name: 'Strategy Council',
  description:
    'General-purpose council for product, architecture, delivery, cost and risk decisions. Each member argues only inside its own lane.',
  agents: [
    {
      id: 'architecture',
      name: 'Architecture & Systems',
      roleTitle: 'Systems Architect',
      color: '#4f8cff',
      avatar: { shape: 'obelisk' },
      voice: { rate: 0.95, pitch: 0.9 },
      scope: {
        summary: 'System topology, scalability, data flow, latency and failure modes.',
        in: [
          {
            tag: 'arch.topology',
            label: 'System topology',
            signals: [
              'service',
              'component',
              'monolith',
              'microservice',
              'topology',
              'integration',
            ],
          },
          {
            tag: 'arch.scalability',
            label: 'Scalability',
            signals: ['scale', 'throughput', 'load', 'concurrency', 'traffic', 'horizontal'],
          },
          {
            tag: 'arch.dataflow',
            label: 'Data flow & storage',
            signals: ['database', 'storage', 'pipeline', 'queue', 'schema', 'replication'],
          },
          {
            tag: 'arch.latency',
            label: 'Latency',
            signals: ['latency', 'response time', 'p99', 'slow', 'real-time', 'bottleneck'],
          },
          {
            tag: 'arch.failure-modes',
            label: 'Failure modes',
            signals: [
              'outage',
              'failover',
              'redundancy',
              'single point of failure',
              'downtime',
              'retry',
            ],
          },
        ],
        out: [
          { topic: 'Costs, pricing and budgets', deferTo: 'economics' },
          { topic: 'Timelines, staffing and sequencing', deferTo: 'execution' },
          { topic: 'Threats, access control and compliance', deferTo: 'security' },
          { topic: 'User value and prioritisation', deferTo: 'product' },
        ],
      },
      watches: ['sec.data-privacy', 'econ.resource-budget', 'prod.acceptance'],
      subAgents: [
        {
          id: 'latency-bottleneck-analyst',
          name: 'Latency & Bottleneck Analyst',
          task: 'Trace the critical request paths and flag where latency or throughput will break first.',
          kind: 'simulation',
          scopeTags: ['arch.latency', 'arch.scalability'],
        },
        {
          id: 'data-storage-mapper',
          name: 'Data & Storage Mapper',
          task: 'Map where data is created, stored, moved and read, and the consistency each hop needs.',
          kind: 'draft',
          scopeTags: ['arch.dataflow', 'arch.topology'],
        },
        {
          id: 'resilience-chaos-checker',
          name: 'Resilience & Chaos Checker',
          task: 'Enumerate failure scenarios and check that each has detection and recovery.',
          kind: 'check',
          scopeTags: ['arch.failure-modes'],
        },
      ],
    },
    {
      id: 'product',
      name: 'Product & Scope',
      roleTitle: 'Product Lead',
      color: '#2fbf8f',
      avatar: { shape: 'orb' },
      voice: { rate: 1.05, pitch: 1.1 },
      scope: {
        summary: 'User value, problem framing, edge cases, acceptance criteria and prioritisation.',
        in: [
          {
            tag: 'prod.user-value',
            label: 'User value',
            signals: ['user', 'customer', 'value', 'need', 'pain', 'adoption'],
          },
          {
            tag: 'prod.problem-framing',
            label: 'Problem framing',
            signals: ['problem', 'goal', 'outcome', 'why', 'job to be done', 'success'],
          },
          {
            tag: 'prod.edge-cases',
            label: 'Edge cases',
            signals: ['edge case', 'empty state', 'error case', 'unusual', 'corner case', 'misuse'],
          },
          {
            tag: 'prod.acceptance',
            label: 'Acceptance criteria',
            signals: ['acceptance', 'definition of done', 'criteria', 'requirement', 'must have'],
          },
          {
            tag: 'prod.priority',
            label: 'Prioritisation & MVP',
            signals: ['mvp', 'priority', 'scope', 'roadmap', 'feature', 'cut'],
          },
        ],
        out: [
          { topic: 'Technical design and infrastructure', deferTo: 'architecture' },
          { topic: 'Delivery dates and staffing', deferTo: 'execution' },
          { topic: 'Pricing models and margins', deferTo: 'economics' },
        ],
      },
      watches: ['exec.milestones', 'econ.pricing', 'sec.compliance'],
      subAgents: [
        {
          id: 'user-journey-critic',
          name: 'User Journey Critic',
          task: 'Walk the main user journey and mark where value is delivered or lost.',
          kind: 'check',
          scopeTags: ['prod.user-value', 'prod.problem-framing'],
        },
        {
          id: 'edge-case-hunter',
          name: 'Edge-Case Hunter',
          task: 'List the unusual inputs, states and users the proposal has not accounted for.',
          kind: 'check',
          scopeTags: ['prod.edge-cases'],
        },
        {
          id: 'scope-mvp-cutter',
          name: 'Scope & MVP Cutter',
          task: 'Separate must-haves from nice-to-haves and draft acceptance criteria for the MVP.',
          kind: 'draft',
          scopeTags: ['prod.priority', 'prod.acceptance'],
        },
      ],
    },
    {
      id: 'execution',
      name: 'Execution & Delivery',
      roleTitle: 'Delivery Lead',
      color: '#f2a33a',
      avatar: { shape: 'prism' },
      voice: { rate: 1.1, pitch: 1 },
      scope: {
        summary: 'Milestones, dependencies, sequencing, staffing capacity and blockers.',
        in: [
          {
            tag: 'exec.milestones',
            label: 'Milestones',
            signals: ['milestone', 'deadline', 'launch date', 'timeline', 'quarter', 'week'],
          },
          {
            tag: 'exec.dependencies',
            label: 'Dependencies',
            signals: [
              'depends on',
              'dependency',
              'prerequisite',
              'handoff',
              'vendor',
              'third party',
            ],
          },
          {
            tag: 'exec.sequencing',
            label: 'Sequencing',
            signals: ['sequence', 'phase', 'order', 'first', 'parallel', 'critical path'],
          },
          {
            tag: 'exec.capacity',
            label: 'Staffing & capacity',
            signals: ['team', 'headcount', 'capacity', 'hire', 'bandwidth', 'engineers'],
          },
          {
            tag: 'exec.blockers',
            label: 'Blockers',
            signals: ['blocker', 'blocked', 'risk to schedule', 'delay', 'slip', 'waiting'],
          },
        ],
        out: [
          { topic: 'Whether a security control is adequate', deferTo: 'security' },
          { topic: 'What to build and why', deferTo: 'product' },
          { topic: 'Budget and cost trade-offs', deferTo: 'economics' },
        ],
      },
      watches: ['sec.controls', 'arch.topology', 'prod.priority'],
      subAgents: [
        {
          id: 'dependency-grapher',
          name: 'Dependency Grapher',
          task: 'Build the dependency graph between workstreams and external parties.',
          kind: 'draft',
          scopeTags: ['exec.dependencies'],
        },
        {
          id: 'critical-path-planner',
          name: 'Critical Path Planner',
          task: 'Order the work, find the critical path and place milestones on it.',
          kind: 'simulation',
          scopeTags: ['exec.sequencing', 'exec.milestones'],
        },
        {
          id: 'risk-blocker-tracker',
          name: 'Risk & Blocker Tracker',
          task: 'List schedule risks, capacity gaps and known blockers with owners.',
          kind: 'check',
          scopeTags: ['exec.blockers', 'exec.capacity'],
        },
      ],
    },
    {
      id: 'economics',
      name: 'Economics & Unit Cost',
      roleTitle: 'Economist',
      color: '#c792ea',
      avatar: { shape: 'crown' },
      voice: { rate: 0.95, pitch: 0.95 },
      scope: {
        summary: 'Costs, pricing, margins, ROI and resource budget.',
        in: [
          {
            tag: 'econ.costs',
            label: 'Cost drivers',
            signals: ['cost', 'spend', 'infrastructure bill', 'license', 'expense', 'opex'],
          },
          {
            tag: 'econ.pricing',
            label: 'Pricing',
            signals: ['price', 'pricing', 'tier', 'subscription', 'plan', 'discount'],
          },
          {
            tag: 'econ.margins',
            label: 'Margins & unit economics',
            signals: ['margin', 'unit economics', 'cac', 'ltv', 'gross margin', 'per user'],
          },
          {
            tag: 'econ.roi',
            label: 'Return on investment',
            signals: ['roi', 'payback', 'revenue', 'return', 'business case', 'break even'],
          },
          {
            tag: 'econ.resource-budget',
            label: 'Resource budget',
            signals: ['budget', 'runway', 'funding', 'allocation', 'capex', 'burn'],
          },
        ],
        out: [
          { topic: 'Technical feasibility', deferTo: 'architecture' },
          { topic: 'Schedule and staffing plans', deferTo: 'execution' },
          { topic: 'Which features users value', deferTo: 'product' },
        ],
      },
      watches: ['arch.scalability', 'exec.capacity', 'prod.priority'],
      subAgents: [
        {
          id: 'cost-driver-estimator',
          name: 'Cost Driver Estimator',
          task: 'Estimate the main fixed and variable cost drivers and their ranges.',
          kind: 'estimate',
          scopeTags: ['econ.costs', 'econ.resource-budget'],
        },
        {
          id: 'unit-economics-modeler',
          name: 'Unit Economics Modeler',
          task: 'Model price, cost per unit and margin per customer segment.',
          kind: 'simulation',
          scopeTags: ['econ.pricing', 'econ.margins'],
        },
        {
          id: 'budget-sensitivity-checker',
          name: 'Budget Sensitivity Checker',
          task: 'Stress the budget and ROI against pessimistic assumptions.',
          kind: 'check',
          scopeTags: ['econ.roi', 'econ.resource-budget'],
        },
      ],
    },
    {
      id: 'security',
      name: 'Security & Risk',
      roleTitle: 'Security Officer',
      color: '#ef5f67',
      avatar: { shape: 'shard' },
      voice: { rate: 0.9, pitch: 0.85 },
      scope: {
        summary: 'Threats, access control, compliance, data privacy and abuse vectors.',
        in: [
          {
            tag: 'sec.threats',
            label: 'Threat model',
            signals: ['attack', 'threat', 'vulnerability', 'exploit', 'breach', 'attacker'],
          },
          {
            tag: 'sec.access',
            label: 'Authentication & access',
            signals: ['auth', 'login', 'permission', 'role', 'sso', 'mfa'],
          },
          {
            tag: 'sec.compliance',
            label: 'Compliance & policy',
            signals: ['gdpr', 'soc 2', 'hipaa', 'compliance', 'regulation', 'audit'],
          },
          {
            tag: 'sec.data-privacy',
            label: 'Data privacy',
            signals: ['pii', 'personal data', 'privacy', 'retention', 'consent', 'encryption'],
          },
          {
            tag: 'sec.abuse',
            label: 'Abuse vectors',
            signals: ['abuse', 'fraud', 'spam', 'bot', 'rate limit', 'scraping'],
          },
          {
            tag: 'sec.controls',
            label: 'Security controls',
            signals: [
              'control',
              'review',
              'pen test',
              'hardening',
              'security requirement',
              'sign-off',
            ],
          },
        ],
        out: [
          { topic: 'Schedule impact of security work', deferTo: 'execution' },
          { topic: 'Cost of security tooling', deferTo: 'economics' },
          { topic: 'System design beyond security boundaries', deferTo: 'architecture' },
        ],
      },
      watches: ['arch.dataflow', 'prod.edge-cases', 'exec.sequencing'],
      subAgents: [
        {
          id: 'threat-modeler',
          name: 'Threat Modeler',
          task: 'Identify assets, entry points and the most likely attack paths.',
          kind: 'simulation',
          scopeTags: ['sec.threats', 'sec.abuse'],
        },
        {
          id: 'access-data-guard',
          name: 'Access & Data Guard',
          task: 'Check who can reach which data and whether controls match its sensitivity.',
          kind: 'check',
          scopeTags: ['sec.access', 'sec.data-privacy', 'sec.controls'],
        },
        {
          id: 'compliance-policy-checker',
          name: 'Compliance & Policy Checker',
          task: 'Match the proposal against the regulations and policies that apply.',
          kind: 'check',
          scopeTags: ['sec.compliance'],
        },
      ],
    },
    {
      id: 'contrarian',
      name: "Devil's Advocate",
      roleTitle: 'Contrarian',
      color: '#9aa4b8',
      avatar: { shape: 'helix' },
      voice: { rate: 1, pitch: 0.8 },
      scope: {
        summary:
          'Flawed assumptions, blind spots, over-optimism and failure post-mortems, strictly within the topic presented.',
        in: [
          {
            tag: 'devil.assumptions',
            label: 'Flawed assumptions',
            signals: ['assume', 'assumption', 'obviously', 'everyone', 'always', 'never'],
          },
          {
            tag: 'devil.blind-spots',
            label: 'Blind spots',
            signals: ['overlooked', 'ignore', 'missing', 'unknown', 'not considered', 'bias'],
          },
          {
            tag: 'devil.optimism',
            label: 'Over-optimism',
            signals: ['easy', 'quick', 'simple', 'guaranteed', 'best case', 'just'],
          },
          {
            tag: 'devil.failure-postmortem',
            label: 'Failure post-mortem',
            signals: ['fail', 'post-mortem', 'went wrong', 'pre-mortem', 'collapse', 'regret'],
          },
        ],
        out: [
          { topic: 'Proposing replacement product strategies', deferTo: 'product' },
          { topic: 'Designing technical fixes', deferTo: 'architecture' },
        ],
      },
      watches: ['prod.problem-framing', 'exec.milestones', 'econ.roi'],
      subAgents: [
        {
          id: 'premise-challenger',
          name: 'Premise Challenger',
          task: 'State the premises the proposal relies on and test each against evidence.',
          kind: 'check',
          scopeTags: ['devil.assumptions'],
        },
        {
          id: 'failure-mode-simulator',
          name: 'Failure Mode Simulator',
          task: 'Write the post-mortem for this plan failing a year from now.',
          kind: 'simulation',
          scopeTags: ['devil.failure-postmortem', 'devil.optimism'],
        },
        {
          id: 'bias-spotter',
          name: 'Bias Spotter',
          task: 'Look for optimism, sunk-cost and confirmation bias in the reasoning so far.',
          kind: 'check',
          scopeTags: ['devil.blind-spots', 'devil.optimism'],
        },
      ],
    },
  ],
} as const satisfies CouncilConfigInput;
