import {
  diffCouncils,
  findPresetCouncil,
  type AssistantConversation,
  type AssistantMessage,
  type AssistantProposal,
  type CouncilAgent,
  type CouncilConfig,
} from '@aether/shared';

/** Test data for the assistant UI: a preset council, edits of it, and proposals. */

export const strategy = findPresetCouncil('strategy-council') as CouncilConfig;

const T0 = '2026-12-12T10:00:00.000Z';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** A small new council: the preset's first two members, renamed. */
export function newCouncil(): CouncilConfig {
  const council = clone(strategy);
  return {
    ...council,
    id: 'legal-review',
    name: 'Legal Review',
    description: 'Reviews contracts and privacy.',
    agents: council.agents.slice(0, 3),
  };
}

export const compliance: CouncilAgent = {
  ...clone(strategy.agents[0]!),
  id: 'compliance',
  name: 'Compliance',
  roleTitle: 'Compliance Lead',
  color: '#44aa88',
};

/** The preset with a member added, one removed, and one changed (role + a sub-agent). */
export function editedStrategy(): CouncilConfig {
  const council = clone(strategy);
  const [first, ...rest] = council.agents;
  const changed: CouncilAgent = {
    ...first!,
    roleTitle: 'Chief Architect',
    subAgents: first!.subAgents.slice(0, -1),
  };
  return { ...council, agents: [changed, ...rest.slice(0, -1), compliance] };
}

export function proposal(overrides: Partial<AssistantProposal> = {}): AssistantProposal {
  const after = newCouncil();
  return {
    id: 'p1',
    conversationId: 'c1',
    kind: 'create_council',
    status: 'pending',
    summary: 'Create council “Legal Review” with 3 members',
    councilId: null,
    before: null,
    after,
    baseUpdatedAt: null,
    diff: diffCouncils(null, after),
    notes: [],
    session: null,
    result: null,
    createdAt: T0,
    decidedAt: null,
    ...overrides,
  };
}

export function editProposal(overrides: Partial<AssistantProposal> = {}): AssistantProposal {
  const after = editedStrategy();
  return proposal({
    id: 'p-edit',
    kind: 'edit_council',
    summary: 'Add a Compliance member',
    councilId: strategy.id,
    before: strategy,
    after,
    baseUpdatedAt: T0,
    diff: diffCouncils(strategy, after),
    ...overrides,
  });
}

export function deleteProposal(overrides: Partial<AssistantProposal> = {}): AssistantProposal {
  return proposal({
    id: 'p-delete',
    kind: 'delete_council',
    summary: 'Delete council “Strategy Council”',
    councilId: strategy.id,
    before: strategy,
    after: null,
    baseUpdatedAt: T0,
    diff: diffCouncils(strategy, null),
    notes: ['Past sessions with this council stay viewable, replayable and exportable'],
    ...overrides,
  });
}

export function sessionProposal(overrides: Partial<AssistantProposal> = {}): AssistantProposal {
  return proposal({
    id: 'p-session',
    kind: 'start_session',
    summary: 'Start Open Debate with “Strategy Council”: Should we raise prices?',
    councilId: strategy.id,
    before: null,
    after: null,
    diff: null,
    session: { councilId: strategy.id, mode: 'debate', prompt: 'Should we raise prices?' },
    ...overrides,
  });
}

export function message(overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return {
    seq: 1,
    role: 'user',
    text: 'list councils',
    createdAt: T0,
    proposalId: null,
    trace: [],
    ...overrides,
  };
}

export function conversation(
  overrides: Partial<AssistantConversation> = {},
): AssistantConversation {
  return {
    id: 'c1',
    title: 'New conversation',
    createdAt: T0,
    updatedAt: T0,
    messages: [],
    proposals: [],
    ...overrides,
  };
}
