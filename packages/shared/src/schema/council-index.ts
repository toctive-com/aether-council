import type { CouncilAgent, CouncilConfig, ScopeItem, SubAgent } from './council.js';
import type { AgentId, ScopeTag, SubAgentId } from './ids.js';

/**
 * Read-only lookup tables over a validated council. Build once per session; every governance
 * rule and selector resolves ids through this instead of scanning arrays.
 */
export interface CouncilIndex {
  readonly council: CouncilConfig;
  readonly agentIds: readonly AgentId[];
  agent(id: AgentId): CouncilAgent | undefined;
  /** Owner of a scope tag (each tag has exactly one). */
  tagOwner(tag: ScopeTag): AgentId | undefined;
  scopeItem(tag: ScopeTag): ScopeItem | undefined;
  /** Parent council agent of a sub-agent. */
  subAgentOwner(id: SubAgentId): AgentId | undefined;
  subAgent(id: SubAgentId): SubAgent | undefined;
  /** Agents that watch the given tag, i.e. whose domain is affected by claims about it. */
  watchersOf(tag: ScopeTag): readonly AgentId[];
}

export function indexCouncil(council: CouncilConfig): CouncilIndex {
  const agents = new Map<AgentId, CouncilAgent>();
  const tagOwners = new Map<ScopeTag, AgentId>();
  const scopeItems = new Map<ScopeTag, ScopeItem>();
  const subOwners = new Map<SubAgentId, AgentId>();
  const subAgents = new Map<SubAgentId, SubAgent>();
  const watchers = new Map<ScopeTag, AgentId[]>();

  for (const agent of council.agents) {
    agents.set(agent.id, agent);
    for (const item of agent.scope.in) {
      tagOwners.set(item.tag, agent.id);
      scopeItems.set(item.tag, item);
    }
    for (const sub of agent.subAgents) {
      subOwners.set(sub.id, agent.id);
      subAgents.set(sub.id, sub);
    }
    for (const tag of agent.watches) {
      const list = watchers.get(tag);
      if (list) list.push(agent.id);
      else watchers.set(tag, [agent.id]);
    }
  }

  const agentIds = council.agents.map((a) => a.id);
  return {
    council,
    agentIds,
    agent: (id) => agents.get(id),
    tagOwner: (tag) => tagOwners.get(tag),
    scopeItem: (tag) => scopeItems.get(tag),
    subAgentOwner: (id) => subOwners.get(id),
    subAgent: (id) => subAgents.get(id),
    watchersOf: (tag) => watchers.get(tag) ?? [],
  };
}
