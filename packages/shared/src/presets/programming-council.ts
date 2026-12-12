import type { CouncilConfigInput } from '../schema/council.js';

/** Engineering review council: architecture, code quality, testing, performance, AppSec and delivery. */
export const programmingCouncil = {
  schemaVersion: 1,
  id: 'programming-council',
  name: 'Programming Council',
  description:
    'Reviews software designs, refactors and build plans. Each member owns one engineering concern and defers the rest.',
  agents: [
    {
      id: 'software-architect',
      name: 'Software Architect',
      roleTitle: 'Principal Engineer',
      color: '#5b9dff',
      avatar: { shape: 'obelisk' },
      scope: {
        summary: 'Module boundaries, design patterns, data models and dependency direction.',
        in: [
          {
            tag: 'swarch.modules',
            label: 'Modules & layering',
            signals: ['module', 'layer', 'package', 'monorepo', 'coupling', 'cohesion'],
          },
          {
            tag: 'swarch.boundaries',
            label: 'API boundaries',
            signals: ['interface', 'api', 'contract', 'boundary', 'abstraction', 'facade'],
          },
          {
            tag: 'swarch.patterns',
            label: 'Design patterns',
            signals: [
              'pattern',
              'event sourcing',
              'cqrs',
              'dependency injection',
              'state machine',
              'architecture',
            ],
          },
          {
            tag: 'swarch.data-model',
            label: 'Data model',
            signals: ['schema', 'entity', 'table', 'model', 'migration', 'relation'],
          },
        ],
        out: [
          { topic: 'Line-level code style', deferTo: 'code-quality' },
          { topic: 'Runtime performance numbers', deferTo: 'performance' },
          { topic: 'Security vulnerabilities', deferTo: 'appsec' },
        ],
      },
      watches: ['perf.queries', 'test.strategy', 'ship.release'],
      subAgents: [
        {
          id: 'module-boundary-mapper',
          name: 'Module Boundary Mapper',
          task: 'Map modules and the direction of every dependency between them.',
          kind: 'draft',
          scopeTags: ['swarch.modules', 'swarch.boundaries'],
        },
        {
          id: 'pattern-auditor',
          name: 'Pattern Auditor',
          task: 'Check that the chosen patterns fit the problem and are applied consistently.',
          kind: 'check',
          scopeTags: ['swarch.patterns'],
        },
        {
          id: 'data-model-reviewer',
          name: 'Data Model Reviewer',
          task: 'Review entities, relations and migration safety of the data model.',
          kind: 'check',
          scopeTags: ['swarch.data-model'],
        },
      ],
    },
    {
      id: 'code-quality',
      name: 'Code Quality',
      roleTitle: 'Staff Reviewer',
      color: '#38c6a3',
      avatar: { shape: 'lattice' },
      scope: {
        summary: 'Readability, complexity, conventions and technical debt.',
        in: [
          {
            tag: 'code.readability',
            label: 'Readability',
            signals: ['readable', 'naming', 'clarity', 'comment', 'confusing', 'refactor'],
          },
          {
            tag: 'code.complexity',
            label: 'Complexity',
            signals: [
              'complex',
              'nested',
              'cyclomatic',
              'god class',
              'long function',
              'duplication',
            ],
          },
          {
            tag: 'code.conventions',
            label: 'Conventions',
            signals: ['lint', 'convention', 'style guide', 'format', 'consistency', 'idiom'],
          },
          {
            tag: 'code.tech-debt',
            label: 'Technical debt',
            signals: ['debt', 'legacy', 'hack', 'todo', 'workaround', 'dead code'],
          },
        ],
        out: [
          { topic: 'System-level architecture', deferTo: 'software-architect' },
          { topic: 'Test strategy', deferTo: 'testing' },
        ],
      },
      watches: ['swarch.patterns', 'test.fixtures'],
      subAgents: [
        {
          id: 'complexity-profiler',
          name: 'Complexity Profiler',
          task: 'Find the functions and files with the highest complexity and duplication.',
          kind: 'check',
          scopeTags: ['code.complexity'],
        },
        {
          id: 'convention-linter',
          name: 'Convention Linter',
          task: 'Check naming, structure and idioms against the project conventions.',
          kind: 'check',
          scopeTags: ['code.conventions', 'code.readability'],
        },
        {
          id: 'debt-ledger-keeper',
          name: 'Debt Ledger Keeper',
          task: 'List the debt the change adds or removes, with an estimated interest cost.',
          kind: 'estimate',
          scopeTags: ['code.tech-debt'],
        },
      ],
    },
    {
      id: 'testing',
      name: 'Testing & QA',
      roleTitle: 'Test Architect',
      color: '#f0b429',
      avatar: { shape: 'prism' },
      scope: {
        summary: 'Test strategy, coverage, fixtures and flakiness.',
        in: [
          {
            tag: 'test.strategy',
            label: 'Test strategy',
            signals: [
              'test',
              'unit test',
              'integration test',
              'e2e',
              'test pyramid',
              'contract test',
            ],
          },
          {
            tag: 'test.coverage',
            label: 'Coverage gaps',
            signals: ['coverage', 'untested', 'edge case', 'regression', 'assertion', 'branch'],
          },
          {
            tag: 'test.fixtures',
            label: 'Fixtures & test data',
            signals: ['fixture', 'mock', 'stub', 'seed data', 'factory', 'snapshot'],
          },
          {
            tag: 'test.flakiness',
            label: 'Flakiness',
            signals: ['flaky', 'intermittent', 'race', 'timeout', 'nondeterministic', 'retry'],
          },
        ],
        out: [
          { topic: 'Production performance tuning', deferTo: 'performance' },
          { topic: 'CI pipeline mechanics', deferTo: 'devex-delivery' },
        ],
      },
      watches: ['swarch.boundaries', 'ship.ci', 'code.complexity'],
      subAgents: [
        {
          id: 'coverage-gap-finder',
          name: 'Coverage Gap Finder',
          task: 'Find behaviour that no test exercises, starting with the riskiest paths.',
          kind: 'check',
          scopeTags: ['test.coverage'],
        },
        {
          id: 'test-pyramid-planner',
          name: 'Test Pyramid Planner',
          task: 'Propose which behaviours belong at unit, integration and end-to-end level.',
          kind: 'draft',
          scopeTags: ['test.strategy', 'test.fixtures'],
        },
        {
          id: 'flake-hunter',
          name: 'Flake Hunter',
          task: 'Spot timing, ordering and shared-state hazards that make tests flaky.',
          kind: 'check',
          scopeTags: ['test.flakiness'],
        },
      ],
    },
    {
      id: 'performance',
      name: 'Performance',
      roleTitle: 'Performance Engineer',
      color: '#ff7a59',
      avatar: { shape: 'ring' },
      scope: {
        summary: 'Runtime speed, memory, database queries and payload size.',
        in: [
          {
            tag: 'perf.runtime',
            label: 'Runtime hot paths',
            signals: ['slow', 'cpu', 'hot path', 'loop', 'latency', 'profiling'],
          },
          {
            tag: 'perf.memory',
            label: 'Memory',
            signals: ['memory', 'leak', 'allocation', 'garbage collection', 'heap', 'cache size'],
          },
          {
            tag: 'perf.queries',
            label: 'Database queries',
            signals: ['query', 'n+1', 'index', 'join', 'sql', 'orm'],
          },
          {
            tag: 'perf.bundle',
            label: 'Payload & bundle size',
            signals: ['bundle', 'payload', 'download size', 'lazy load', 'tree shaking', 'asset'],
          },
        ],
        out: [
          { topic: 'Code style and naming', deferTo: 'code-quality' },
          { topic: 'Module structure decisions', deferTo: 'software-architect' },
        ],
      },
      watches: ['swarch.data-model', 'ship.observability'],
      subAgents: [
        {
          id: 'hot-path-profiler',
          name: 'Hot Path Profiler',
          task: 'Estimate where CPU and memory go on the hottest request paths.',
          kind: 'simulation',
          scopeTags: ['perf.runtime', 'perf.memory'],
        },
        {
          id: 'query-plan-inspector',
          name: 'Query Plan Inspector',
          task: 'Check queries for missing indexes, N+1 patterns and full scans.',
          kind: 'check',
          scopeTags: ['perf.queries'],
        },
        {
          id: 'payload-auditor',
          name: 'Payload Auditor',
          task: 'Measure bundle and response sizes against a budget.',
          kind: 'estimate',
          scopeTags: ['perf.bundle'],
        },
      ],
    },
    {
      id: 'appsec',
      name: 'Application Security',
      roleTitle: 'AppSec Engineer',
      color: '#e5484d',
      avatar: { shape: 'shard' },
      scope: {
        summary: 'Input handling, authorisation, secrets and supply-chain risk.',
        in: [
          {
            tag: 'appsec.input',
            label: 'Input handling',
            signals: [
              'injection',
              'xss',
              'sanitize',
              'validation',
              'deserialization',
              'user input',
            ],
          },
          {
            tag: 'appsec.auth',
            label: 'AuthN & AuthZ',
            signals: ['auth', 'session', 'token', 'jwt', 'permission', 'csrf'],
          },
          {
            tag: 'appsec.secrets',
            label: 'Secrets',
            signals: ['secret', 'api key', 'credential', 'env var', 'vault', 'password'],
          },
          {
            tag: 'appsec.dependencies',
            label: 'Supply chain',
            signals: ['dependency', 'package', 'cve', 'npm', 'lockfile', 'upgrade'],
          },
        ],
        out: [
          { topic: 'Release scheduling of fixes', deferTo: 'devex-delivery' },
          { topic: 'Test coverage of fixes', deferTo: 'testing' },
        ],
      },
      watches: ['swarch.boundaries', 'ship.release', 'test.fixtures'],
      subAgents: [
        {
          id: 'injection-scanner',
          name: 'Injection Scanner',
          task: 'Trace untrusted input to every sink and flag unsafe handling.',
          kind: 'check',
          scopeTags: ['appsec.input'],
        },
        {
          id: 'authz-reviewer',
          name: 'AuthZ Reviewer',
          task: 'Check every route and action for missing or inconsistent authorisation.',
          kind: 'check',
          scopeTags: ['appsec.auth', 'appsec.secrets'],
        },
        {
          id: 'supply-chain-checker',
          name: 'Supply Chain Checker',
          task: 'Review new and outdated dependencies for known vulnerabilities and risk.',
          kind: 'check',
          scopeTags: ['appsec.dependencies'],
        },
      ],
    },
    {
      id: 'devex-delivery',
      name: 'DevEx & Delivery',
      roleTitle: 'Platform Engineer',
      color: '#a78bfa',
      avatar: { shape: 'helix' },
      scope: {
        summary: 'CI pipelines, releases, observability and developer experience.',
        in: [
          {
            tag: 'ship.ci',
            label: 'CI pipeline',
            signals: ['ci', 'pipeline', 'build', 'github actions', 'cache', 'artifact'],
          },
          {
            tag: 'ship.release',
            label: 'Release & rollout',
            signals: ['release', 'deploy', 'rollout', 'feature flag', 'rollback', 'canary'],
          },
          {
            tag: 'ship.observability',
            label: 'Observability',
            signals: ['logging', 'metrics', 'tracing', 'alert', 'dashboard', 'monitoring'],
          },
          {
            tag: 'ship.dx',
            label: 'Developer experience',
            signals: ['onboarding', 'local dev', 'tooling', 'docs', 'script', 'hot reload'],
          },
        ],
        out: [
          { topic: 'Which tests to write', deferTo: 'testing' },
          { topic: 'Vulnerability triage', deferTo: 'appsec' },
        ],
      },
      watches: ['test.flakiness', 'appsec.dependencies', 'perf.bundle'],
      subAgents: [
        {
          id: 'pipeline-doctor',
          name: 'Pipeline Doctor',
          task: 'Find slow, redundant or fragile CI steps.',
          kind: 'check',
          scopeTags: ['ship.ci', 'ship.dx'],
        },
        {
          id: 'release-planner',
          name: 'Release Planner',
          task: 'Draft a rollout with flags, canaries and a rollback path.',
          kind: 'draft',
          scopeTags: ['ship.release'],
        },
        {
          id: 'telemetry-checker',
          name: 'Telemetry Checker',
          task: 'Check that the change can be observed and alerted on in production.',
          kind: 'check',
          scopeTags: ['ship.observability'],
        },
      ],
    },
  ],
} as const satisfies CouncilConfigInput;
