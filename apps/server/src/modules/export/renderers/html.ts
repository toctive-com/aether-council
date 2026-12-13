import {
  formatDeferralLine,
  headNameOf,
  indexCouncil,
  sourceDomain,
  type CitedPoint,
  type CouncilIndex,
  type ExecutionPlan,
  type Severity,
  type TranscriptEntry,
} from '@aether/shared';
import type { ExportInput } from './index.js';
import {
  MODE_LABELS,
  TURN_KIND_LABELS,
  agentName,
  anchorId,
  escapeHtml,
  exportTitle,
  providerLabel,
  scopeLabel,
  subAgentName,
} from './markdown.js';

/* ------------------------------------------------------------------- embedded data */

export interface HtmlRef {
  messageId: string;
  /** Fragment id of the cited entry, or null when it is not in the transcript. */
  anchor: string | null;
}

export interface HtmlPoint {
  text: string;
  refs: HtmlRef[];
}

export type HtmlEntryKind = TranscriptEntry['kind'];

/** A transcript entry with every display string resolved on the server. */
export interface HtmlEntry {
  seq: number;
  kind: HtmlEntryKind;
  anchor: string | null;
  /** The acting agent (drives the accent color); null for the user. */
  agentId: string | null;
  /** Agents this entry concerns, for the per-agent filter tabs. */
  involves: string[];
  title: string;
  meta: string | null;
  text: string;
  tags: { tag: string; label: string }[];
  sources: string[];
  /** Pages (sources) the entry cites. */
  pages: HtmlRef[];
  replyTo: HtmlRef | null;
  severity: Severity | null;
  streaming: boolean;
  /** The session ended mid-message; the text is partial. */
  cutShort: boolean;
}

export interface HtmlPlanStep {
  id: string;
  title: string;
  tag: string;
  tagLabel: string;
  acceptanceCriteria: string[];
  dependsOn: { id: string; title: string }[];
  critical: boolean;
}

export interface HtmlPlan {
  goal: string;
  criticalPath: { id: string; title: string; agentId: string }[];
  lanes: { agentId: string; agentName: string; steps: HtmlPlanStep[] }[];
  issues: { kind: string; message: string; stepIds: string[] }[];
}

export interface HtmlPayload {
  format: 'aether-council-transcript';
  version: 1;
  title: string;
  session: {
    id: string;
    mode: string;
    modeLabel: string;
    prompt: string;
    status: string;
    startedAt: string;
    exportedAt: string;
    seed: number;
    provider: string;
  };
  council: { id: string; name: string; description: string };
  agents: { id: string; name: string; roleTitle: string; color: string }[];
  summary: {
    chair: HtmlPoint[];
    sections: { agentId: string; agentName: string; points: HtmlPoint[] }[];
  } | null;
  /** The private chat with the Head of Council; null when there was none. */
  head: {
    name: string;
    chat: { role: 'user' | 'head'; summary: boolean; text: string; refs: HtmlRef[] }[];
  } | null;
  plan: HtmlPlan | null;
  /** Pages read from the user's links or found by web searches. */
  sources: {
    id: string;
    anchor: string;
    title: string;
    url: string;
    origin: string;
    error: string | null;
  }[];
  violations: {
    seq: number;
    agentId: string;
    agentName: string;
    ref: HtmlRef;
    attemptedTag: string;
    action: string;
    detail: string;
  }[];
  entries: HtmlEntry[];
}

/** The data model embedded in the HTML transcript; the page script renders only from this. */
export function buildHtmlPayload(input: ExportInput): HtmlPayload {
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
  const ref = (messageId: string): HtmlRef => {
    const anchor = anchorId(messageId);
    return { messageId, anchor: anchors.has(anchor) ? anchor : null };
  };
  const point = (p: CitedPoint): HtmlPoint => ({ text: p.text, refs: p.messageIds.map(ref) });

  return {
    format: 'aether-council-transcript',
    version: 1,
    title: exportTitle(view),
    session: {
      id: view.sessionId,
      mode: view.mode,
      modeLabel: MODE_LABELS[view.mode],
      prompt: view.prompt,
      status: input.status,
      startedAt: view.startedAt,
      exportedAt: input.exportedAt,
      seed: view.seed,
      provider: providerLabel(view),
    },
    council: {
      id: view.council.id,
      name: view.council.name,
      description: view.council.description,
    },
    agents: view.council.agents.map((a) => ({
      id: a.id,
      name: a.name,
      roleTitle: a.roleTitle,
      color: a.color,
    })),
    summary: view.summary && {
      chair: view.summary.chair.map(point),
      sections: view.summary.sections
        .filter((s) => s.points.length > 0)
        .map((s) => ({
          agentId: s.ownerAgentId,
          agentName: agentName(index, s.ownerAgentId),
          points: s.points.map(point),
        })),
    },
    head:
      view.head.chat.length === 0
        ? null
        : {
            name: headNameOf(view.council),
            chat: view.head.chat.map((m) =>
              m.role === 'user'
                ? { role: 'user' as const, summary: false, text: m.text, refs: [] }
                : {
                    role: 'head' as const,
                    summary: m.kind === 'summary',
                    text: m.text,
                    refs: m.citations.map(ref),
                  },
            ),
          },
    plan: view.plan && planPayload(view.plan, index),
    sources: view.sources.map((source) => ({
      id: source.sourceId,
      anchor: anchorId(source.sourceId),
      title: source.title || sourceDomain(source.url),
      url: source.url,
      origin:
        source.origin === 'link'
          ? 'A link you sent'
          : `Found by ${
              source.foundBy?.subAgentId
                ? subAgentName(index, source.foundBy.subAgentId)
                : agentName(index, source.foundBy?.councilAgentId ?? '')
            }`,
      error: source.status === 'failed' ? (source.error ?? 'Not read') : null,
    })),
    violations: view.violations.map((v) => ({
      seq: v.seq,
      agentId: v.agentId,
      agentName: agentName(index, v.agentId),
      ref: ref(v.messageId),
      attemptedTag: v.attemptedTag,
      action: v.action,
      detail: v.detail,
    })),
    entries: view.transcript.map((e) => entryPayload(e, index, ref)),
  };
}

function entryPayload(
  entry: TranscriptEntry,
  index: CouncilIndex,
  ref: (messageId: string) => HtmlRef,
): HtmlEntry {
  const base = {
    seq: entry.seq,
    kind: entry.kind,
    anchor: null,
    meta: null,
    tags: [],
    sources: [],
    pages: [],
    replyTo: null,
    severity: null,
    streaming: false,
    cutShort: false,
  };
  const name = (id: string) => agentName(index, id);
  switch (entry.kind) {
    case 'agent':
      return {
        ...base,
        anchor: anchorId(entry.messageId),
        agentId: entry.agentId,
        involves: [entry.agentId],
        title: name(entry.agentId),
        meta: TURN_KIND_LABELS[entry.turnKind],
        text: entry.text,
        tags: entry.scopeTags.map((tag) => ({ tag, label: scopeLabel(index, tag) })),
        sources: entry.citationsToSubAgents.map((id) => subAgentName(index, id)),
        pages: entry.citationsToSources.map(ref),
        replyTo: entry.inReplyToMessageId ? ref(entry.inReplyToMessageId) : null,
        streaming: entry.streaming,
        cutShort: entry.cutShort === true,
      };
    case 'user':
      return {
        ...base,
        anchor: anchorId(entry.messageId),
        agentId: null,
        involves: entry.targetAgentId
          ? [entry.targetAgentId]
          : entry.mentions.filter((m) => m !== 'all'),
        title: `You → ${entry.targetAgentId ? name(entry.targetAgentId) : 'Council'}`,
        text: entry.text,
      };
    case 'finding':
      return {
        ...base,
        agentId: entry.agentId,
        involves: [entry.agentId],
        title: `${name(entry.agentId)} › ${subAgentName(index, entry.subAgentId)}`,
        meta: 'Sub-agent finding',
        text: entry.findingSummary,
        pages: entry.sourceIds.map(ref),
        severity: entry.severity,
      };
    case 'deferral':
      return {
        ...base,
        agentId: entry.agentId,
        involves: [entry.agentId, entry.toAgentId],
        title: name(entry.agentId),
        meta: 'Deferral',
        text: formatDeferralLine(name(entry.toAgentId), entry.topic),
        replyTo: ref(entry.messageId),
      };
    case 'challenge':
      return {
        ...base,
        agentId: entry.challengerId,
        involves: [entry.challengerId, entry.targetAgentId],
        title: name(entry.challengerId),
        meta: 'Cross-examination',
        text: `${name(entry.challengerId)} challenges ${name(entry.targetAgentId)} on ${scopeLabel(index, entry.intersectingTag)}`,
        tags: [{ tag: entry.intersectingTag, label: scopeLabel(index, entry.intersectingTag) }],
        replyTo: ref(entry.targetMessageId),
      };
    case 'head_directive':
      return {
        ...base,
        anchor: anchorId(entry.messageId),
        agentId: null,
        involves: [...entry.targetAgentIds],
        title: `${headNameOf(index.council)} → ${entry.targetAgentIds.map(name).join(', ')}`,
        text: entry.text,
      };
    case 'head_action':
      return {
        ...base,
        agentId: null,
        involves: entry.agentId ? [entry.agentId] : [],
        title: headNameOf(index.council),
        meta: 'Floor action',
        text: entry.note,
      };
    case 'ping':
      return {
        ...base,
        agentId: entry.agentId,
        involves: [entry.agentId, entry.triggeredByAgentId],
        title: name(entry.agentId),
        meta: 'Raised hand',
        text: `✋ ${name(entry.agentId)} raised a hand (${entry.severity}): ${entry.reasonInScope}`,
        tags: [{ tag: entry.scopeTag, label: scopeLabel(index, entry.scopeTag) }],
        replyTo: ref(entry.triggeringMessageId),
        severity: entry.severity,
      };
  }
}

function planPayload(plan: ExecutionPlan, index: CouncilIndex): HtmlPlan {
  const steps = new Map(plan.lanes.flatMap((l) => l.steps.map((s) => [s.id, s] as const)));
  const critical = new Set(plan.criticalPath);
  const titled = (id: string) => ({ id, title: steps.get(id)?.title ?? id });
  return {
    goal: plan.goal,
    criticalPath: plan.criticalPath.map((id) => ({
      ...titled(id),
      agentId: steps.get(id)?.ownerAgentId ?? '',
    })),
    lanes: plan.lanes.map((lane) => ({
      agentId: lane.ownerAgentId,
      agentName: agentName(index, lane.ownerAgentId),
      steps: lane.steps.map((s) => ({
        id: s.id,
        title: s.title,
        tag: s.scopeTag,
        tagLabel: scopeLabel(index, s.scopeTag),
        acceptanceCriteria: [...s.acceptanceCriteria],
        dependsOn: s.dependsOn.map(titled),
        critical: critical.has(s.id),
      })),
    })),
    issues: plan.issues.map((i) => ({ kind: i.kind, message: i.message, stepIds: [...i.stepIds] })),
  };
}

/**
 * JSON for a `<script type="application/json">` block. Escaping `<`, `>` and `&` means no
 * `</script>` or `<!--` in session text can end the block early; U+2028/9 are escaped for
 * older JS parsers. `JSON.parse` restores every character unchanged.
 */
export function embedJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/* ------------------------------------------------------------------------- document */

/** A single self-contained, offline, interactive HTML transcript. */
export function renderHtmlTranscript(input: ExportInput): string {
  const payload = buildHtmlPayload(input);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="AetherCouncil export">
<title>${escapeHtml(payload.title)}</title>
<style>${STYLES}</style>
</head>
<body>
<div class="page">
<header id="report-header" class="report-header"></header>
<noscript><p class="notice">This transcript is rendered by an inline script. Enable JavaScript to read it, or use the Markdown export.</p></noscript>
<section id="summary" class="card summary" aria-labelledby="summary-title" hidden></section>
<section id="head-chat" class="card summary" aria-labelledby="head-chat-title" hidden></section>
<nav class="tabs" id="tabs" aria-label="Transcript views"></nav>
<div class="toolbar" id="toolbar">
<label class="search"><span class="visually-hidden">Search transcript</span><input id="search" type="search" placeholder="Search transcript" autocomplete="off"></label>
<label class="toggle"><input id="show-findings" type="checkbox" checked> Sub-agent findings</label>
<p class="count" id="count" aria-live="polite"></p>
</div>
<main id="views"></main>
<section id="sources" class="card summary" aria-labelledby="sources-title" hidden></section>
<footer class="report-footer" id="report-footer"></footer>
</div>
<script type="application/json" id="session-data">${embedJson(payload)}</script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

const STYLES = `
:root {
  color-scheme: light dark;
  --bg: #f6f7f9;
  --surface: #ffffff;
  --surface-2: #eef0f4;
  --text: #1c2030;
  --muted: #5a6275;
  --border: #d8dce5;
  --link: #2f5bd3;
  --focus: #2f5bd3;
  --flash: #fff1b8;
  --info: #5a6275;
  --notable: #a35d00;
  --critical: #b3261e;
  --accent: #8a93a6;
  --radius: 8px;
  --font: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #12141a;
    --surface: #1a1d25;
    --surface-2: #232733;
    --text: #e6e8ee;
    --muted: #a0a7b8;
    --border: #323849;
    --link: #8fb0ff;
    --focus: #8fb0ff;
    --flash: #4a3f12;
    --info: #a0a7b8;
    --notable: #f0b35a;
    --critical: #ff8a80;
  }
}
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.55 var(--font); }
.page { max-width: 960px; margin: 0 auto; padding: 24px 16px 48px; }
a { color: var(--link); }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 4px; }
h1, h2, h3 { line-height: 1.25; margin: 0; }
h1 { font-size: 1.6rem; }
h2 { font-size: 1.15rem; }
h3 { font-size: 1rem; }
p { margin: 0; }
code, .tag { font-family: var(--mono); font-size: 0.82em; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.notice { padding: 12px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px; }

.report-header { display: grid; gap: 10px; margin-bottom: 20px; }
.eyebrow { color: var(--muted); font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.06em; }
.prompt { margin: 0; padding: 10px 14px; border-left: 3px solid var(--border); background: var(--surface); border-radius: 0 var(--radius) var(--radius) 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.meta { display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 0; font-size: 0.85rem; color: var(--muted); }
.meta div { display: flex; gap: 6px; min-width: 0; }
.meta dt { font-weight: 600; }
.meta dd { margin: 0; overflow-wrap: anywhere; }
.status { display: inline-block; padding: 0 8px; border-radius: 999px; background: var(--surface-2); color: var(--text); }

.summary { display: grid; gap: 12px; margin-bottom: 20px; }
.summary ul { margin: 0; padding-left: 20px; display: grid; gap: 6px; }
.summary details summary { cursor: pointer; color: var(--muted); font-weight: 600; }
.summary details[open] summary { margin-bottom: 8px; }
.summary h3 { margin: 10px 0 4px; display: flex; align-items: center; gap: 8px; }
.cite { font-family: var(--mono); font-size: 0.78em; margin-left: 4px; white-space: nowrap; }

.tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.tab { font: inherit; font-size: 0.88rem; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 999px; padding: 4px 12px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.tab:hover { background: var(--surface-2); }
.tab[aria-pressed="true"] { background: var(--text); color: var(--bg); border-color: var(--text); }
.dot { width: 9px; height: 9px; border-radius: 50%; background: var(--accent); flex: none; }

.toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin-bottom: 12px; }
.search { flex: 1 1 220px; min-width: 0; }
.search input { width: 100%; font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 7px 10px; }
.toggle { font-size: 0.88rem; color: var(--muted); display: inline-flex; gap: 6px; align-items: center; }
.count { font-size: 0.85rem; color: var(--muted); }

.transcript { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.entry { background: var(--surface); border: 1px solid var(--border); border-left: 4px solid var(--accent); border-radius: var(--radius); padding: 10px 14px; min-width: 0; transition: background-color 0.4s ease; }
.entry.flash { background: var(--flash); }
.entry-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; font-size: 0.88rem; }
.entry-name { font-size: 0.95rem; min-width: 0; overflow-wrap: anywhere; }
.entry-name .dot { display: inline-block; margin-right: 7px; vertical-align: 0.05em; }
.entry-meta { color: var(--muted); }
.entry-text { margin-top: 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
.entry-foot { margin-top: 6px; font-size: 0.82rem; color: var(--muted); overflow-wrap: anywhere; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.tag { display: inline-block; padding: 1px 7px; border-radius: 4px; background: var(--surface-2); color: var(--muted); }
.entry-user { border-left-color: var(--text); background: var(--surface-2); }
.entry-note { background: transparent; border-style: dashed; border-left-style: solid; padding: 6px 12px; }
.entry-note .entry-text { margin-top: 2px; font-style: italic; }
.entry-finding { background: transparent; padding: 6px 12px; font-size: 0.9rem; }
.entry-finding .entry-text { margin-top: 2px; }
.sev { font-size: 0.75rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
.sev-info { color: var(--info); }
.sev-notable { color: var(--notable); }
.sev-critical { color: var(--critical); }
.badge { font-size: 0.75rem; padding: 0 6px; border-radius: 4px; border: 1px solid var(--border); color: var(--muted); }
.empty { color: var(--muted); padding: 16px 0; }

.plan { display: grid; gap: 16px; }
.path { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0 0; padding: 0; list-style: none; }
.path li { display: inline-flex; align-items: center; gap: 6px; }
.path li + li::before { content: "\\2192"; color: var(--muted); }
.path a { padding: 2px 8px; border-radius: 999px; border: 1px solid var(--accent); text-decoration: none; color: var(--text); font-size: 0.88rem; }
.lane { border-top: 4px solid var(--accent); }
.lane h3 { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.step { border: 1px solid var(--border); border-radius: var(--radius); padding: 8px 12px; min-width: 0; transition: background-color 0.4s ease; }
.step.critical { border-color: var(--accent); box-shadow: inset 3px 0 0 var(--accent); }
.step.flash { background: var(--flash); }
.step-head { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.step ul { margin: 6px 0 0; padding-left: 18px; font-size: 0.9rem; }
.issues { margin: 0; padding-left: 20px; }

.table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }
table { border-collapse: collapse; width: 100%; min-width: 560px; font-size: 0.88rem; }
th, td { text-align: left; vertical-align: top; padding: 8px 10px; border-bottom: 1px solid var(--border); }
th { background: var(--surface-2); font-weight: 600; }
tr:last-child td { border-bottom: none; }

.report-footer { margin-top: 28px; font-size: 0.8rem; color: var(--muted); }

@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
}
`;

/**
 * The page script. Plain ES2017, no dependencies. Every piece of session text goes through
 * `textContent`; agent colors come from the validated council config (6-digit hex).
 */
const SCRIPT = `
(function () {
  'use strict';
  var data = JSON.parse(document.getElementById('session-data').textContent);
  var agents = {};
  data.agents.forEach(function (a) { agents[a.id] = a; });
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var COLOR = /^#[0-9a-fA-F]{6}$/;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function accent(node, agentId) {
    var agent = agents[agentId];
    if (agent && COLOR.test(agent.color)) node.style.setProperty('--accent', agent.color);
    return node;
  }
  function dot(agentId) { return accent(el('span', 'dot'), agentId); }
  function formatDate(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? iso : d.toLocaleString();
  }
  function flash(node) {
    node.classList.add('flash');
    window.setTimeout(function () { node.classList.remove('flash'); }, 1600);
  }
  function scrollToNode(node) {
    if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');
    node.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    node.focus({ preventScroll: true });
    flash(node);
  }

  /* header */
  var header = document.getElementById('report-header');
  header.appendChild(el('p', 'eyebrow', data.council.name));
  var h1 = el('h1', null, data.session.modeLabel);
  header.appendChild(h1);
  header.appendChild(el('blockquote', 'prompt', data.session.prompt));
  var meta = el('dl', 'meta');
  [
    ['Status', data.session.status, 'status'],
    ['Started', formatDate(data.session.startedAt)],
    ['Provider', data.session.provider],
    ['Seed', data.session.seed],
    ['Session', data.session.id]
  ].forEach(function (row) {
    var wrap = el('div');
    wrap.appendChild(el('dt', null, row[0]));
    var dd = el('dd');
    dd.appendChild(el('span', row[2] || null, row[1]));
    wrap.appendChild(dd);
    meta.appendChild(wrap);
  });
  header.appendChild(meta);
  document.getElementById('report-footer').textContent =
    'Exported ' + formatDate(data.session.exportedAt) + ' from AetherCouncil. ' + data.council.description;

  /* citations */
  function citeLink(ref) {
    if (!ref.anchor) return el('span', 'cite', ref.messageId);
    var a = el('a', 'cite', ref.messageId);
    a.href = '#' + ref.anchor;
    a.addEventListener('click', function (event) {
      event.preventDefault();
      reveal(ref.anchor);
    });
    return a;
  }
  function pointList(points) {
    var ul = el('ul');
    points.forEach(function (p) {
      var li = el('li', null, p.text);
      p.refs.forEach(function (ref) { li.appendChild(citeLink(ref)); });
      ul.appendChild(li);
    });
    return ul;
  }

  /* summary */
  if (data.summary) {
    var summary = document.getElementById('summary');
    summary.hidden = false;
    var title = el('h2', null, 'Chair summary');
    title.id = 'summary-title';
    summary.appendChild(title);
    if (data.summary.chair.length) summary.appendChild(pointList(data.summary.chair));
    else summary.appendChild(el('p', 'empty', 'The chair made no points.'));
    if (data.summary.sections.length) {
      var details = el('details');
      details.appendChild(el('summary', null, 'Positions by agent'));
      data.summary.sections.forEach(function (s) {
        var h = el('h3');
        h.appendChild(dot(s.agentId));
        h.appendChild(document.createTextNode(s.agentName));
        details.appendChild(h);
        details.appendChild(pointList(s.points));
      });
      summary.appendChild(details);
    }
  }

  /* Head of Council: the private chat */
  if (data.head) {
    var chat = document.getElementById('head-chat');
    chat.hidden = false;
    var chatTitle = el('h2', null, data.head.name);
    chatTitle.id = 'head-chat-title';
    chat.appendChild(chatTitle);
    chat.appendChild(el('p', 'empty', 'Your private chat with ' + data.head.name + '; members did not see it.'));
    var chatList = el('ul');
    data.head.chat.forEach(function (m) {
      var li = el('li');
      var who = m.role === 'user' ? 'You' : data.head.name + (m.summary ? ' · summary' : '');
      li.appendChild(el('strong', null, who + ': '));
      li.appendChild(document.createTextNode(m.text));
      m.refs.forEach(function (ref) { li.appendChild(citeLink(ref)); });
      chatList.appendChild(li);
    });
    chat.appendChild(chatList);
  }

  /* sources: pages read or found */
  if (data.sources.length) {
    var sourcesNode = document.getElementById('sources');
    sourcesNode.hidden = false;
    var sourcesTitle = el('h2', null, 'Sources');
    sourcesTitle.id = 'sources-title';
    sourcesNode.appendChild(sourcesTitle);
    var sourceList = el('ul');
    data.sources.forEach(function (s) {
      var li = el('li');
      li.id = s.anchor;
      li.appendChild(el('span', 'cite', s.id));
      li.appendChild(document.createTextNode(' '));
      var a = el('a', null, s.title);
      a.href = s.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      li.appendChild(a);
      li.appendChild(el('span', 'entry-meta', ' · ' + s.origin + (s.error ? ' · not read: ' + s.error : '')));
      sourceList.appendChild(li);
    });
    sourcesNode.appendChild(sourceList);
  }

  /* transcript */
  var views = document.getElementById('views');
  var transcriptView = el('section');
  transcriptView.setAttribute('aria-label', 'Transcript');
  var list = el('ol', 'transcript');
  transcriptView.appendChild(list);
  var empty = el('p', 'empty', 'No entries match.');
  empty.hidden = true;
  transcriptView.appendChild(empty);
  views.appendChild(transcriptView);

  var rows = data.entries.map(function (entry) {
    var cls = 'entry entry-' + entry.kind;
    if (entry.kind === 'deferral' || entry.kind === 'challenge' || entry.kind === 'ping' || entry.kind === 'head_action') cls += ' entry-note';
    var li = el('li', cls);
    if (entry.agentId) accent(li, entry.agentId);
    if (entry.anchor) li.id = entry.anchor;
    var head = el('div', 'entry-head');
    var name = el('strong', 'entry-name');
    if (entry.agentId) name.appendChild(dot(entry.agentId));
    name.appendChild(document.createTextNode(entry.title));
    head.appendChild(name);
    if (entry.meta) head.appendChild(el('span', 'entry-meta', entry.meta));
    if (entry.severity) head.appendChild(el('span', 'sev sev-' + entry.severity, entry.severity));
    if (entry.streaming) head.appendChild(el('span', 'badge', 'still speaking'));
    if (entry.cutShort) head.appendChild(el('span', 'badge', 'cut short'));
    if (entry.anchor) head.appendChild(el('span', 'entry-meta cite', entry.anchor));
    li.appendChild(head);
    li.appendChild(el('p', 'entry-text', entry.text || '(no text)'));
    if (entry.tags.length) {
      var chips = el('div', 'chips');
      entry.tags.forEach(function (t) {
        var chip = el('span', 'tag', t.tag);
        chip.title = t.label;
        chips.appendChild(chip);
      });
      li.appendChild(chips);
    }
    if (entry.pages.length) {
      var pages = el('p', 'entry-foot', 'Pages:');
      entry.pages.forEach(function (ref) { pages.appendChild(citeLink(ref)); });
      li.appendChild(pages);
    }
    if (entry.sources.length || entry.replyTo) {
      var foot = el('p', 'entry-foot');
      if (entry.sources.length) foot.appendChild(document.createTextNode('Sources: ' + entry.sources.join(', ') + (entry.replyTo ? ' · ' : '')));
      if (entry.replyTo) {
        foot.appendChild(document.createTextNode(entry.kind === 'agent' ? 'In reply to' : 'On'));
        foot.appendChild(citeLink(entry.replyTo));
      }
      li.appendChild(foot);
    }
    list.appendChild(li);
    var haystack = [entry.title, entry.meta, entry.text, entry.sources.join(' ')]
      .concat(entry.tags.map(function (t) { return t.tag + ' ' + t.label; }))
      .join(' ').toLowerCase();
    return { entry: entry, node: li, haystack: haystack };
  });

  /* plan */
  var planView = null;
  if (data.plan) {
    planView = el('section', 'plan');
    planView.setAttribute('aria-label', 'Goal plan');
    var overview = el('div', 'card');
    overview.appendChild(el('h2', null, 'Goal plan'));
    overview.appendChild(el('p', 'entry-text', data.plan.goal));
    overview.appendChild(el('h3', null, 'Critical path')).style.marginTop = '12px';
    if (data.plan.criticalPath.length) {
      var path = el('ol', 'path');
      data.plan.criticalPath.forEach(function (step) {
        var li = el('li');
        li.appendChild(stepLink(step, accent(el('a'), step.agentId)));
        path.appendChild(li);
      });
      overview.appendChild(path);
    } else {
      overview.appendChild(el('p', 'empty', 'No critical path.'));
    }
    if (data.plan.issues.length) {
      overview.appendChild(el('h3', null, 'Issues')).style.marginTop = '12px';
      var issues = el('ul', 'issues');
      data.plan.issues.forEach(function (i) {
        issues.appendChild(el('li', null, i.kind.replace(/_/g, ' ') + ': ' + i.message + ' (' + i.stepIds.join(', ') + ')'));
      });
      overview.appendChild(issues);
    }
    planView.appendChild(overview);
    data.plan.lanes.forEach(function (lane) {
      var card = accent(el('section', 'card lane'), lane.agentId);
      var h = el('h3');
      h.appendChild(dot(lane.agentId));
      h.appendChild(document.createTextNode(lane.agentName));
      card.appendChild(h);
      if (!lane.steps.length) card.appendChild(el('p', 'empty', 'No steps in this lane.'));
      var steps = el('ol', 'steps');
      lane.steps.forEach(function (step) {
        var li = el('li', 'step' + (step.critical ? ' critical' : ''));
        li.id = 'step-' + step.id;
        var head = el('div', 'step-head');
        head.appendChild(el('strong', null, step.title));
        head.appendChild(el('code', null, step.id));
        var tag = el('span', 'tag', step.tag);
        tag.title = step.tagLabel;
        head.appendChild(tag);
        if (step.critical) head.appendChild(el('span', 'badge', 'critical path'));
        li.appendChild(head);
        var criteria = el('ul');
        step.acceptanceCriteria.forEach(function (c) { criteria.appendChild(el('li', null, c)); });
        li.appendChild(criteria);
        var deps = el('p', 'entry-foot');
        if (step.dependsOn.length) {
          deps.appendChild(document.createTextNode('Depends on: '));
          step.dependsOn.forEach(function (d, i) {
            if (i > 0) deps.appendChild(document.createTextNode(', '));
            deps.appendChild(stepLink(d, el('a')));
          });
        } else {
          deps.textContent = 'No dependencies';
        }
        li.appendChild(deps);
        steps.appendChild(li);
      });
      card.appendChild(steps);
      planView.appendChild(card);
    });
    views.appendChild(planView);
  }
  function stepLink(step, a) {
    a.textContent = step.title;
    a.href = '#step-' + step.id;
    a.addEventListener('click', function (event) {
      event.preventDefault();
      var target = document.getElementById('step-' + step.id);
      if (target) scrollToNode(target);
    });
    return a;
  }

  /* scope audit */
  var auditView = null;
  if (data.violations.length) {
    auditView = el('section');
    auditView.setAttribute('aria-label', 'Scope audit');
    auditView.appendChild(el('h2', null, 'Scope audit')).style.marginBottom = '6px';
    auditView.appendChild(el('p', 'entry-foot', 'Claims the guardrail repaired or dropped. Audit only: never spoken.')).style.marginBottom = '10px';
    var wrap = el('div', 'table-wrap');
    var table = el('table');
    var thead = el('thead');
    var hr = el('tr');
    ['Agent', 'Message', 'Attempted tag', 'Action', 'Detail'].forEach(function (h) { hr.appendChild(el('th', null, h)); });
    thead.appendChild(hr);
    table.appendChild(thead);
    var tbody = el('tbody');
    data.violations.forEach(function (v) {
      var tr = el('tr');
      tr.appendChild(el('td', null, v.agentName));
      var msg = el('td');
      msg.appendChild(citeLink(v.ref));
      tr.appendChild(msg);
      var tagCell = el('td');
      tagCell.appendChild(el('code', null, v.attemptedTag));
      tr.appendChild(tagCell);
      tr.appendChild(el('td', null, v.action));
      tr.appendChild(el('td', null, v.detail));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    auditView.appendChild(wrap);
    views.appendChild(auditView);
  }

  /* tabs + filtering */
  var state = { view: 'all', query: '', findings: true };
  var tabs = [{ id: 'all', label: 'All council' }];
  data.agents.forEach(function (a) { tabs.push({ id: 'agent:' + a.id, label: a.name, agentId: a.id }); });
  if (planView) tabs.push({ id: 'plan', label: 'Goal plan' });
  if (auditView) tabs.push({ id: 'audit', label: 'Scope audit (' + data.violations.length + ')' });
  var tabBar = document.getElementById('tabs');
  var tabButtons = tabs.map(function (tab) {
    var button = el('button', 'tab');
    button.type = 'button';
    if (tab.agentId) button.appendChild(dot(tab.agentId));
    button.appendChild(document.createTextNode(tab.label));
    button.addEventListener('click', function () { state.view = tab.id; update(); });
    tabBar.appendChild(button);
    return { tab: tab, button: button };
  });
  var search = document.getElementById('search');
  var showFindings = document.getElementById('show-findings');
  var toolbar = document.getElementById('toolbar');
  var count = document.getElementById('count');
  search.addEventListener('input', function () { state.query = search.value.trim().toLowerCase(); update(); });
  showFindings.addEventListener('change', function () { state.findings = showFindings.checked; update(); });

  function visible(row) {
    if (!state.findings && row.entry.kind === 'finding') return false;
    if (state.view.indexOf('agent:') === 0 && row.entry.involves.indexOf(state.view.slice(6)) < 0) return false;
    return !state.query || row.haystack.indexOf(state.query) >= 0;
  }
  function update() {
    tabButtons.forEach(function (t) { t.button.setAttribute('aria-pressed', String(t.tab.id === state.view)); });
    var isTranscript = state.view === 'all' || state.view.indexOf('agent:') === 0;
    transcriptView.hidden = !isTranscript;
    toolbar.hidden = !isTranscript;
    if (planView) planView.hidden = state.view !== 'plan';
    if (auditView) auditView.hidden = state.view !== 'audit';
    if (!isTranscript) return;
    var shown = 0;
    rows.forEach(function (row) {
      var on = visible(row);
      row.node.hidden = !on;
      if (on) shown += 1;
    });
    empty.hidden = shown > 0;
    count.textContent = shown + ' of ' + rows.length + ' entries';
  }
  function reveal(anchor) {
    var target = document.getElementById(anchor);
    if (!target) return;
    if (target.hidden || transcriptView.hidden) {
      state.view = 'all';
      state.query = '';
      search.value = '';
      if (target.classList.contains('entry-finding')) { state.findings = true; showFindings.checked = true; }
      update();
    }
    scrollToNode(target);
  }
  update();
})();
`;
