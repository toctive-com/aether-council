import {
  formatDeferralLine,
  headNameOf,
  indexCouncil,
  sourceDomain,
  type AgentEntry,
  type CitedPoint,
  type CouncilIndex,
  type ExecutionPlan,
  type FindingEntry,
  type SessionMode,
  type SessionView,
  type TranscriptEntry,
  type TurnKind,
} from '@aether/shared';
import type { ExportInput } from './index.js';

/* ------------------------------------------------------- shared labels (also used by html.ts) */

export const MODE_LABELS: Readonly<Record<SessionMode, string>> = {
  problem: 'Problem analysis',
  debate: 'Open debate',
  goal: 'Goal & execution plan',
};

export const TURN_KIND_LABELS: Readonly<Record<TurnKind, string>> = {
  position: 'Position',
  challenge: 'Challenge',
  defense: 'Defense',
  plan_contribution: 'Plan contribution',
  spotlight_reply: 'Spotlight reply',
  invited: 'Invited',
};

/** "<Council name>: <mode label>", the title of every human-readable export. */
export function exportTitle(view: SessionView): string {
  return `${view.council.name}: ${MODE_LABELS[view.mode]}`;
}

/** Display name for an agent id, falling back to the id for agents missing from the council. */
export function agentName(index: CouncilIndex, agentId: string): string {
  return index.agent(agentId)?.name ?? agentId;
}

export function subAgentName(index: CouncilIndex, subAgentId: string): string {
  return index.subAgent(subAgentId)?.name ?? subAgentId;
}

/** Human label for a scope tag ("Access control"), or the raw tag when nobody owns it. */
export function scopeLabel(index: CouncilIndex, tag: string): string {
  return index.scopeItem(tag)?.label ?? tag;
}

/** "mock", or "openai (council: gpt-x, sub-agents: gpt-y)". */
export function providerLabel(view: SessionView): string {
  const { kind, councilModel, subAgentModel } = view.provider;
  const models = [
    councilModel ? `council: ${councilModel}` : null,
    subAgentModel ? `sub-agents: ${subAgentModel}` : null,
  ].filter((m): m is string => m !== null);
  return models.length > 0 ? `${kind} (${models.join(', ')})` : kind;
}

/** A fragment id safe for HTML `id` attributes and Markdown links. `msg-3` stays `msg-3`. */
export function anchorId(messageId: string): string {
  return messageId.replace(/[^A-Za-z0-9_-]/g, '_');
}

/* ------------------------------------------------------------------------- escaping */

/**
 * Escapes characters that Markdown or embedded HTML would interpret in running text. A bare
 * `&` stays readable; only one that would start an entity reference (`&lt;`) is escaped.
 */
function inline(text: string): string {
  return text.replace(/[\\`*_[\]<>]/g, (c) => `\\${c}`).replace(/&(?=#?[A-Za-z0-9]+;)/g, '&amp;');
}

/** One line of running text; also neutralises block syntax (headings, lists) at its start. */
function textLine(line: string): string {
  return inline(line)
    .replace(/^(\s*)(#|[+-](?=\s))/, '$1\\$2')
    .replace(/^(\s*\d+)([.)])(?=\s|$)/, '$1\\$2');
}

/** Running text that may span several lines: keeps line breaks as hard breaks. */
function paragraph(text: string): string {
  return text.split(/\r?\n/).map(textLine).join('  \n');
}

/** A table cell: one line, pipes escaped. */
function cell(text: string): string {
  return inline(text.replace(/\r?\n/g, ' ')).replace(/\|/g, '\\|');
}

function code(text: string): string {
  // Tags and ids are slugs; strip backticks defensively so a span can never break out.
  return `\`${text.replace(/`/g, '')}\``;
}

/** A code span inside a table cell: GFM still splits on pipes there unless they are escaped. */
function codeCell(text: string): string {
  return code(text.replace(/\r?\n/g, ' ')).replace(/\|/g, '\\|');
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

/* --------------------------------------------------------------------------- report */

/** A readable, structured Markdown report of the session. */
export function renderMarkdownReport(input: ExportInput): string {
  const { view } = input;
  const index = indexCouncil(view.council);
  const anchors = new Set([
    ...view.transcript.flatMap((e) =>
      e.kind === 'agent' || e.kind === 'user' || e.kind === 'head_directive'
        ? [anchorId(e.messageId)]
        : [],
    ),
    ...view.sources.map((s) => anchorId(s.sourceId)),
  ]);
  const cite = (messageIds: readonly string[]) =>
    messageIds
      .map((id) => {
        const anchor = anchorId(id);
        return anchors.has(anchor) ? `[${inline(id)}](#${anchor})` : inline(id);
      })
      .join(' ');

  const sections = [
    header(input),
    promptSection(view),
    councilSection(view),
    summarySection(view, index, cite),
    headChatSection(view, cite),
    view.plan ? planSection(view.plan, index) : null,
    transcriptSection(view, index, cite),
    view.sources.length > 0 ? sourcesSection(view, index) : null,
    view.violations.length > 0 ? auditSection(view, index) : null,
  ].filter((s): s is string => s !== null);
  return `${sections.join('\n\n')}\n`;
}

/** The private chat with the Head of Council, when there was one. */
function headChatSection(view: SessionView, cite: Cite): string | null {
  if (view.head.chat.length === 0) return null;
  const name = inline(headNameOf(view.council));
  const parts = [`## ${name}`, '', `_Your private chat with ${name}; members did not see it._`];
  for (const message of view.head.chat) {
    const who =
      message.role === 'user'
        ? '**You**'
        : `**${name}**${message.kind === 'summary' ? ' · summary' : ''}`;
    parts.push('', who, '', paragraph(message.text));
    if (message.role === 'head' && message.citations.length > 0) {
      parts.push('', `_Sources: ${cite(message.citations)}_`);
    }
  }
  return parts.join('\n');
}

function header({ view, exportedAt, status }: ExportInput): string {
  return [
    `# ${inline(exportTitle(view))}`,
    '',
    `- **Session:** ${code(view.sessionId)}`,
    `- **Started:** ${view.startedAt}`,
    `- **Exported:** ${exportedAt}`,
    `- **Status:** ${code(status)}`,
    `- **Seed:** ${view.seed}`,
    `- **Provider:** ${inline(providerLabel(view))}`,
  ].join('\n');
}

function promptSection(view: SessionView): string {
  const quoted = view.prompt
    .split(/\r?\n/)
    .map((line) => (line.trim() ? `> ${textLine(line)}` : '>'))
    .join('\n');
  return `## Prompt\n\n${quoted}`;
}

function councilSection(view: SessionView): string {
  const rows = view.council.agents.map((agent) => [
    cell(agent.name),
    cell(agent.roleTitle),
    cell(agent.scope.in.map((s) => s.label).join(', ')),
    cell(agent.subAgents.map((s) => s.name).join(', ')),
  ]);
  return `## Council\n\n${table(['Agent', 'Role', 'In scope', 'Sub-agents'], rows)}`;
}

function summarySection(view: SessionView, index: CouncilIndex, cite: Cite): string {
  const parts = ['## Summary'];
  const { summary } = view;
  if (!summary) {
    parts.push('_No summary has been synthesized for this session yet._');
    return parts.join('\n\n');
  }
  const points = (list: readonly CitedPoint[]) =>
    list.map((p) => `- ${inline(p.text)} ${cite(p.messageIds)}`).join('\n');
  parts.push(summary.chair.length > 0 ? points(summary.chair) : '_The chair made no points._');
  for (const section of summary.sections) {
    if (section.points.length === 0) continue;
    parts.push(`### ${inline(agentName(index, section.ownerAgentId))}`, points(section.points));
  }
  return parts.join('\n\n');
}

function planSection(plan: ExecutionPlan, index: CouncilIndex): string {
  const parts = ['## Execution plan', `**Goal:** ${paragraph(plan.goal)}`];
  for (const lane of plan.lanes) {
    const rows = lane.steps.map((step) => [
      codeCell(step.id),
      cell(step.title),
      codeCell(step.scopeTag),
      step.dependsOn.length > 0 ? step.dependsOn.map(codeCell).join(', ') : '—',
      cell(step.acceptanceCriteria.join('; ')),
    ]);
    parts.push(
      `### ${inline(agentName(index, lane.ownerAgentId))}`,
      rows.length > 0
        ? table(['Step', 'Title', 'Tag', 'Depends on', 'Done when'], rows)
        : '_No steps in this lane._',
    );
  }
  parts.push(
    plan.criticalPath.length > 0
      ? `**Critical path:** ${plan.criticalPath.map(code).join(' → ')}`
      : '**Critical path:** none',
  );
  if (plan.issues.length > 0) {
    const issues = plan.issues.map(
      (i) =>
        `- **${i.kind.replace(/_/g, ' ')}** (${i.stepIds.map(code).join(', ')}): ${inline(i.message)}`,
    );
    parts.push(`**Issues**\n\n${issues.join('\n')}`);
  }
  return parts.join('\n\n');
}

type Cite = (messageIds: readonly string[]) => string;

function transcriptSection(view: SessionView, index: CouncilIndex, cite: Cite): string {
  const blocks = view.transcript
    .map((entry) => transcriptBlock(entry, index, cite))
    .filter((b): b is string => b !== null);
  const parts = ['## Transcript', blocks.length > 0 ? blocks.join('\n\n') : '_Nothing said yet._'];

  const findings = view.transcript.filter((e): e is FindingEntry => e.kind === 'finding');
  for (const agent of view.council.agents) {
    const own = findings.filter((f) => f.agentId === agent.id);
    if (own.length === 0) continue;
    const items = own.map(
      (f) =>
        `- **${inline(subAgentName(index, f.subAgentId))}** (${f.severity}): ${inline(f.findingSummary.replace(/\r?\n/g, ' '))}${
          f.sourceIds.length > 0 ? ` (pages: ${cite(f.sourceIds)})` : ''
        }`,
    );
    parts.push(
      [
        '<details>',
        `<summary>${escapeHtml(agent.name)}: sub-agent findings (${own.length})</summary>`,
        '',
        ...items,
        '',
        '</details>',
      ].join('\n'),
    );
  }
  return parts.join('\n\n');
}

function transcriptBlock(entry: TranscriptEntry, index: CouncilIndex, cite: Cite): string | null {
  switch (entry.kind) {
    case 'agent':
      return agentBlock(entry, index, cite);
    case 'user': {
      const target = entry.targetAgentId ? agentName(index, entry.targetAgentId) : 'Council';
      return [
        `<a id="${anchorId(entry.messageId)}"></a>`,
        `**You** → ${inline(target)}`,
        '',
        paragraph(entry.text),
      ].join('\n');
    }
    case 'deferral':
      return `> _${inline(agentName(index, entry.agentId))}:_ ${inline(
        formatDeferralLine(agentName(index, entry.toAgentId), entry.topic),
      )}`;
    case 'challenge':
      return `> **${inline(agentName(index, entry.challengerId))}** challenges **${inline(
        agentName(index, entry.targetAgentId),
      )}** on ${inline(scopeLabel(index, entry.intersectingTag))}`;
    case 'ping':
      return `> ✋ ${inline(agentName(index, entry.agentId))} raised a hand (${entry.severity}): ${inline(
        entry.reasonInScope,
      )}`;
    case 'head_directive':
      return [
        `<a id="${anchorId(entry.messageId)}"></a>`,
        `**${inline(headNameOf(index.council))}** → ${inline(
          entry.targetAgentIds.map((id) => agentName(index, id)).join(', '),
        )}`,
        '',
        paragraph(entry.text),
      ].join('\n');
    case 'head_action':
      return `> _${inline(headNameOf(index.council))}:_ ${inline(entry.note)}`;
    case 'finding':
      return null; // grouped per agent at the end of the transcript
  }
}

function agentBlock(entry: AgentEntry, index: CouncilIndex, cite: Cite): string {
  const meta = [
    `**${inline(agentName(index, entry.agentId))}**`,
    TURN_KIND_LABELS[entry.turnKind],
    entry.scopeTags.length > 0 ? entry.scopeTags.map(code).join(', ') : null,
    entry.streaming ? '_still speaking_' : null,
    entry.cutShort ? '_cut short when the session ended_' : null,
  ].filter((m): m is string => m !== null);
  const lines = [`<a id="${anchorId(entry.messageId)}"></a>`, meta.join(' · ')];
  if (entry.inReplyToMessageId) {
    lines.push(`In reply to ${cite([entry.inReplyToMessageId])}`);
  }
  lines.push('', entry.text.trim() ? paragraph(entry.text) : '_(no text)_');
  if (entry.citationsToSubAgents.length > 0) {
    lines.push(
      '',
      `_Sources: ${entry.citationsToSubAgents.map((id) => inline(subAgentName(index, id))).join(', ')}_`,
    );
  }
  if (entry.citationsToSources.length > 0) {
    lines.push('', `_Pages: ${cite(entry.citationsToSources)}_`);
  }
  return lines.join('\n');
}

/** Every page read or found, with where it came from; citations link here. */
function sourcesSection(view: SessionView, index: CouncilIndex): string {
  const items = view.sources.map((source) => {
    const title = inline(source.title || sourceDomain(source.url));
    const origin =
      source.origin === 'link'
        ? 'a link you sent'
        : `found by ${inline(
            source.foundBy?.subAgentId
              ? subAgentName(index, source.foundBy.subAgentId)
              : agentName(index, source.foundBy?.councilAgentId ?? ''),
          )}`;
    const status = source.status === 'failed' ? ` — not read: ${inline(source.error ?? '')}` : '';
    return `- <a id="${anchorId(source.sourceId)}"></a>${code(source.sourceId)} [${title}](<${source.url}>) (${origin})${status}`;
  });
  return ['## Sources', '', ...items].join('\n');
}

function auditSection(view: SessionView, index: CouncilIndex): string {
  const rows = view.violations.map((v) => [
    cell(agentName(index, v.agentId)),
    codeCell(v.attemptedTag),
    v.action,
    cell(v.detail),
  ]);
  return `## Scope audit\n\n${table(['Agent', 'Attempted tag', 'Action', 'Detail'], rows)}`;
}

/** For the few raw-HTML fragments (`<summary>`), where Markdown escapes do not apply. */
export function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );
}
