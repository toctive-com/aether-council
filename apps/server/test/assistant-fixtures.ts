import {
  PRESET_COUNCILS,
  type AssistantPageContext,
  type AssistantProposal,
  type CouncilConfig,
  type ModelInfo,
} from '@aether/shared';
import type { AssistantBrainInput, CouncilBrief } from '../src/assistant/brain.js';
import {
  createToolbox,
  type AssistantDataSource,
  type AssistantSessionInfo,
  type ToolContext,
} from '../src/assistant/tools.js';
import type { ProposalDraft } from '../src/persistence/assistant-repository.js';
import type { CouncilRecord } from '../src/persistence/councils-repository.js';

/** In-memory doubles for the assistant's tools, shared by its unit tests. */

export const T0 = '2026-12-12T10:00:00.000Z';

/** The account the unit-test councils belong to. */
export const OWNER_ID = 'user-1';

export function record(config: CouncilConfig, isPreset = false): CouncilRecord {
  return {
    id: config.id,
    name: config.name,
    description: config.description,
    config,
    isPreset,
    ownerId: isPreset ? null : OWNER_ID,
    createdAt: T0,
    updatedAt: T0,
  };
}

/** A user council: the Strategy preset under a new id and name. */
export function userCouncil(id = 'my-council', name = 'My Council'): CouncilConfig {
  const strategy = PRESET_COUNCILS.find((c) => c.id === 'strategy-council')!;
  return { ...structuredClone(strategy), id, name };
}

export const SAMPLE_SESSION: AssistantSessionInfo = {
  id: '11111111-2222-4333-8444-555555555555',
  councilId: 'strategy-council',
  councilName: 'Strategy Council',
  mode: 'debate',
  prompt: 'Should we launch at $29 a month without a free tier?',
  status: 'awaiting_user',
  live: true,
  createdAt: T0,
};

export const FAKE_MODELS: ModelInfo[] = [
  {
    id: 'anthropic/claude-haiku-5.5',
    name: 'Anthropic: Claude Haiku 5.5',
    vendor: 'anthropic',
    contextLength: 200_000,
    promptPricePerMillion: 1,
    completionPricePerMillion: 5,
  },
  {
    id: 'google/gemini-3.8-flash',
    name: 'Google: Gemini 3.8 Flash',
    vendor: 'google',
    contextLength: 1_048_576,
    promptPricePerMillion: 0.3,
    completionPricePerMillion: 2.5,
  },
];

export class FakeWorld implements AssistantDataSource {
  readonly councils: CouncilRecord[];
  readonly sessions: AssistantSessionInfo[];
  readonly proposals: AssistantProposal[] = [];

  constructor(options: { councils?: CouncilRecord[]; sessions?: AssistantSessionInfo[] } = {}) {
    this.councils = options.councils ?? [
      ...PRESET_COUNCILS.map((c) => record(c, true)),
      record(userCouncil()),
    ];
    this.sessions = options.sessions ?? [SAMPLE_SESSION];
  }

  listCouncils = () => Promise.resolve([...this.councils]);
  getCouncil = (id: string) => Promise.resolve(this.councils.find((c) => c.id === id) ?? null);
  listSessions = (limit: number) => Promise.resolve(this.sessions.slice(0, limit));
  getSession = (id: string) => Promise.resolve(this.sessions.find((s) => s.id === id) ?? null);
  /** Set to null to simulate an unreachable catalogue. */
  models: ModelInfo[] | null = FAKE_MODELS;
  listModels = () =>
    this.models ? Promise.resolve([...this.models]) : Promise.reject(new Error('unreachable'));

  createProposal = (draft: ProposalDraft): Promise<AssistantProposal> => {
    const { kind, baseUpdatedAt, ...payload } = draft;
    const proposal: AssistantProposal = {
      id: `p${this.proposals.length + 1}`,
      conversationId: 'c1',
      kind,
      status: 'pending',
      ...payload,
      baseUpdatedAt,
      result: null,
      createdAt: T0,
      decidedAt: null,
    };
    this.proposals.push(proposal);
    return Promise.resolve(proposal);
  };

  get context(): ToolContext {
    return { data: this, proposals: { create: this.createProposal } };
  }

  briefs(): CouncilBrief[] {
    return this.councils.map((c) => ({
      id: c.id,
      name: c.name,
      memberCount: c.config.agents.length,
      isPreset: c.isPreset,
    }));
  }

  /** Brain input for `text`, with the tools bound to this world. */
  input(
    text: string,
    context: AssistantPageContext = { route: '/' },
    history: AssistantBrainInput['history'] = [],
  ): AssistantBrainInput {
    return { text, context, history, councils: this.briefs(), tools: createToolbox(this.context) };
  }
}
