import {
  formatDeferralLine,
  headNameOf,
  type AgentId,
  type CouncilIndex,
  type SessionView,
} from '@aether/shared';
import type { AwarenessLine, FindingRecord } from '../engine/types.js';

export const DEFAULT_AWARENESS_BUDGET = 6000;

/**
 * Observer awareness buffer (PLAN §2.5): the shared transcript as every agent heard it,
 * newest lines kept within a character budget. Derived from the session view on demand,
 * so there is no second copy of the conversation to drift out of sync.
 */
export function awarenessLines(
  index: CouncilIndex,
  view: SessionView,
  budgetChars = DEFAULT_AWARENESS_BUDGET,
): AwarenessLine[] {
  const lines: AwarenessLine[] = [];
  for (const entry of view.transcript) {
    if (entry.kind === 'user') lines.push({ speaker: 'User', text: entry.text });
    else if (entry.kind === 'head_directive') {
      // Members hear the Head address the council; its private chat with the user stays out.
      lines.push({ speaker: headNameOf(view.council), text: entry.text });
    } else if (entry.kind === 'agent' && !entry.streaming && entry.text.length > 0) {
      lines.push({ speaker: index.agent(entry.agentId)?.name ?? entry.agentId, text: entry.text });
    } else if (entry.kind === 'deferral') {
      lines.push({
        speaker: index.agent(entry.agentId)?.name ?? entry.agentId,
        text: `${formatDeferralLine(index.agent(entry.toAgentId)?.name ?? entry.toAgentId)} (${entry.topic})`,
      });
    }
  }

  const kept: AwarenessLine[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]!;
    const cost = line.speaker.length + line.text.length + 2;
    if (used + cost > budgetChars) {
      kept.unshift({ speaker: 'System', text: `${i + 1} earlier line(s) omitted.` });
      break;
    }
    used += cost;
    kept.unshift(line);
  }
  return kept;
}

/** Completed findings of an agent's own squad, excluding sub-agents that failed. */
export function findingsFor(
  view: SessionView,
  agentId: AgentId,
  failed: ReadonlySet<string> = new Set(),
): FindingRecord[] {
  const runtime = view.agents[agentId];
  if (!runtime) return [];
  return Object.values(runtime.subAgents).flatMap((s) =>
    s.status === 'done' && s.findingSummary !== null && s.severity !== null && !failed.has(s.id)
      ? [
          {
            subAgentId: s.id,
            findingSummary: s.findingSummary,
            severity: s.severity,
            ...(s.sourceIds.length > 0 ? { sourceIds: s.sourceIds } : {}),
          },
        ]
      : [],
  );
}
