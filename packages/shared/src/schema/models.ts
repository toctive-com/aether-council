import {
  DEFAULT_HEAD_NAME,
  type CouncilAgent,
  type CouncilConfig,
  type SubAgent,
} from './council.js';

/**
 * The model a council itself asks for, or undefined when it leaves the choice to the
 * account / server defaults. Most specific wins.
 */
export function memberModelOf(council: CouncilConfig, agent: CouncilAgent): string | undefined {
  return agent.model ?? council.models?.member;
}

export function subAgentModelOf(council: CouncilConfig, sub: SubAgent): string | undefined {
  return sub.model ?? council.models?.subAgent;
}

/**
 * The Head of Council's model as the council asks for it: its own, else the members' model.
 * Unset falls back to the account / server member default, like a member.
 */
export function headModelOf(council: CouncilConfig): string | undefined {
  return council.head?.model ?? council.models?.member;
}

/** The name the Head of Council goes by in this council. */
export function headNameOf(council: CouncilConfig): string {
  return council.head?.name ?? DEFAULT_HEAD_NAME;
}

/** Every distinct model a council names explicitly (for display and validation). */
export function modelsNamedBy(council: CouncilConfig): string[] {
  const named = new Set<string>();
  const add = (model: string | undefined) => model !== undefined && named.add(model);
  add(council.models?.member);
  add(council.models?.subAgent);
  add(council.head?.model);
  for (const agent of council.agents) {
    add(agent.model);
    for (const sub of agent.subAgents) add(sub.model);
  }
  return [...named].sort();
}
