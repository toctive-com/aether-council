import {
  DEFAULT_HEAD_NAME,
  MAX_AGENTS,
  MIN_AGENTS,
  WEB_SEARCH_LABELS,
  WEB_SEARCH_MODES,
  parseCouncilConfig,
  webSearchModeOf,
  type ConfigIssue,
  type WebSearchMode,
} from '@aether/shared';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AgentEditor } from './AgentEditor';
import { ModelPicker } from '../models/ModelPicker';
import {
  addAgent,
  normaliseDraft,
  removeAgent,
  setAt,
  setCouncilModel,
  setHeadInstructions,
  setHeadModel,
  setHeadName,
  setWebSearch,
  type CouncilDraft,
} from './council-draft';
import { SelectField, TextField } from './fields';
import { IssueIndex, fieldId, parseJsonText } from './issues';

export interface CouncilEditorProps {
  initial: CouncilDraft;
  mode: 'create' | 'edit';
  /** Saves the validated config; rejects with field issues or a message. */
  onSave: (config: unknown) => Promise<SaveOutcome>;
  onDelete?: () => Promise<SaveOutcome>;
}

export type SaveOutcome = { ok: true } | { ok: false; message: string; issues?: ConfigIssue[] };

type Tab = 'form' | 'json';

const WEB_SEARCH_HINT: Record<WebSearchMode, string> = {
  off: 'No one searches; agents work from the prompt, your links and what they know.',
  sub_agents: 'Each sub-agent searches once for its task; its member reads the pages found.',
  everyone:
    'Sub-agents search, and members also search for their positions and their answers to you.',
};

/** Loose shape check: can the form render this JSON without crashing? (Validity is separate.) */
function isRenderable(value: unknown): value is CouncilDraft {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { agents?: unknown; head?: unknown };
  if (!Array.isArray(v.agents)) return false;
  const head = v.head;
  if (head !== undefined && (typeof head !== 'object' || head === null || Array.isArray(head)))
    return false;
  return v.agents.every((a: unknown) => {
    if (typeof a !== 'object' || a === null) return false;
    const x = a as Record<string, unknown>;
    const scope = x.scope as Record<string, unknown> | undefined;
    const avatar = x.avatar as Record<string, unknown> | undefined;
    return (
      typeof scope === 'object' &&
      scope !== null &&
      Array.isArray(scope.in) &&
      scope.in.every(
        (s: unknown) =>
          typeof s === 'object' &&
          s !== null &&
          Array.isArray((s as { signals?: unknown }).signals),
      ) &&
      Array.isArray(scope.out) &&
      Array.isArray(x.watches) &&
      typeof avatar === 'object' &&
      avatar !== null &&
      Array.isArray(x.subAgents) &&
      x.subAgents.every(
        (s: unknown) =>
          typeof s === 'object' &&
          s !== null &&
          Array.isArray((s as { scopeTags?: unknown }).scopeTags),
      )
    );
  });
}

const pretty = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/**
 * Council editor with two views of one draft: a form (members, lanes, watches, sub-agents)
 * and raw JSON. Both validate live against the shared schema, so every governance rule
 * shows inline before the server sees the council.
 */
export function CouncilEditor({ initial, mode, onSave, onDelete }: CouncilEditorProps) {
  const uid = useId();
  const [draft, setDraft] = useState<CouncilDraft>(initial);
  const [tab, setTab] = useState<Tab>('form');
  const [jsonText, setJsonText] = useState(() => pretty(initial));
  const [openAgents, setOpenAgents] = useState<ReadonlySet<number>>(() => new Set([0]));
  const [status, setStatus] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
  const [serverIssues, setServerIssues] = useState<ConfigIssue[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [savedText, setSavedText] = useState(() => pretty(normaliseDraft(initial)));
  const fileRef = useRef<HTMLInputElement>(null);

  // What would be saved: the form draft, or whatever the JSON tab holds.
  const { json, candidate } = useMemo(() => {
    const parsed = tab === 'json' ? parseJsonText(jsonText) : null;
    const value: unknown = parsed ? (parsed.ok ? parsed.value : null) : normaliseDraft(draft);
    return { json: parsed, candidate: value };
  }, [tab, jsonText, draft]);
  const result = useMemo(
    () => (candidate === null ? null : parseCouncilConfig(candidate)),
    [candidate],
  );
  const issues = useMemo(() => {
    const schemaIssues = result && !result.ok ? result.issues : [];
    return new IssueIndex([...schemaIssues, ...serverIssues]);
  }, [result, serverIssues]);
  const formAvailable = tab === 'form' || (json?.ok === true && isRenderable(json.value));
  const dirty = useMemo(
    () => candidate === null || pretty(candidate) !== savedText,
    [candidate, savedText],
  );

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const edit = (next: CouncilDraft) => {
    setDraft(next);
    setServerIssues([]);
    setStatus(null);
  };

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    if (next === 'json') setJsonText(pretty(normaliseDraft(draft)));
    else if (json?.ok && isRenderable(json.value)) setDraft(json.value);
    else return;
    setTab(next);
  };

  const editJson = (text: string) => {
    setJsonText(text);
    setServerIssues([]);
    setStatus(null);
  };

  const jumpTo = (path: string) => {
    if (tab === 'json') {
      if (!formAvailable) return;
      switchTab('form');
    }
    const agent = /^agents\.(\d+)/.exec(path);
    if (agent) setOpenAgents((s) => new Set(s).add(Number(agent[1])));
    requestAnimationFrame(() => {
      // Nearest rendered ancestor path: list-level issues point at a container.
      for (let p = path; ; p = p.slice(0, Math.max(0, p.lastIndexOf('.')))) {
        const el = document.getElementById(fieldId(p));
        if (el) {
          el.scrollIntoView({ block: 'center' });
          el.focus();
          return;
        }
        if (!p) return;
      }
    });
  };

  const save = async () => {
    if (!result?.ok) return;
    setBusy(true);
    setStatus(null);
    const outcome = await onSave(result.council);
    setBusy(false);
    if (outcome.ok) {
      // What was saved is what the editor holds; comparing against the parsed council
      // would differ in key order (an added `head` or `models` sits elsewhere) and keep
      // reporting unsaved changes.
      setSavedText(pretty(candidate));
      setServerIssues([]);
      setStatus({ tone: 'ok', text: 'Saved.' });
    } else {
      setServerIssues(outcome.issues ?? []);
      setStatus({ tone: 'error', text: outcome.message });
    }
  };

  const importFile = async (file: File) => {
    const text = await file.text();
    const parsed = parseJsonText(text);
    if (!parsed.ok) {
      setStatus({ tone: 'error', text: `${file.name} is not valid JSON: ${parsed.message}` });
      return;
    }
    let value = parsed.value;
    // Editing keeps the council's id; importing over it replaces everything else.
    if (mode === 'edit' && typeof value === 'object' && value !== null)
      value = { ...value, id: draft.id };
    setServerIssues([]);
    if (isRenderable(value)) {
      setDraft(value);
      setJsonText(pretty(value));
      setTab('form');
      setOpenAgents(new Set([0]));
    } else {
      setJsonText(pretty(value));
      setTab('json');
    }
    setStatus({ tone: 'ok', text: `Imported ${file.name}. Review it, then save.` });
  };

  const exportJson = () => {
    const blob = new Blob([tab === 'json' ? jsonText : pretty(normaliseDraft(draft))], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${draft.id || 'council'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const remove = async () => {
    if (!onDelete) return;
    setBusy(true);
    const outcome = await onDelete();
    setBusy(false);
    if (!outcome.ok) setStatus({ tone: 'error', text: outcome.message });
  };

  const canSave = result?.ok === true && dirty && !busy;
  const issueCount = issues.issues.length;

  return (
    <div className="flex flex-col gap-3" data-testid="council-editor">
      <div className="panel sticky top-2 z-10 flex flex-wrap items-center gap-2 px-3 py-2">
        <div
          role="tablist"
          aria-label="Editor view"
          className="flex rounded-lg border border-line p-0.5"
        >
          {(['form', 'json'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              id={`${uid}-tab-${t}`}
              aria-selected={tab === t}
              aria-controls={`${uid}-panel`}
              disabled={t === 'form' && !formAvailable}
              title={
                t === 'form' && !formAvailable
                  ? 'Fix the JSON structure to use the form'
                  : undefined
              }
              onClick={() => switchTab(t)}
              className={`rounded-md px-3 py-1 text-xs disabled:opacity-40 ${
                tab === t ? 'bg-accent-soft text-ink' : 'text-muted hover:text-ink'
              }`}
            >
              {t === 'form' ? 'Form' : 'JSON'}
            </button>
          ))}
        </div>
        <span
          data-testid="editor-validity"
          data-valid={result?.ok === true}
          className={`text-xs ${result?.ok ? 'text-success' : 'text-danger'}`}
        >
          {json && !json.ok
            ? 'JSON syntax error'
            : result?.ok && serverIssues.length === 0
              ? 'Valid council'
              : `${issueCount} ${issueCount === 1 ? 'issue' : 'issues'} to fix`}
        </span>
        {dirty && <span className="text-xs text-faint">· unsaved changes</span>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            aria-label="Import council JSON file"
            data-testid="import-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void importFile(file);
              e.target.value = '';
            }}
          />
          <button type="button" onClick={() => fileRef.current?.click()} className={GHOST}>
            Import JSON
          </button>
          <button type="button" onClick={exportJson} className={GHOST}>
            Export JSON
          </button>
          <button
            type="button"
            disabled={!canSave}
            onClick={() => void save()}
            className="rounded-md bg-accent-strong px-3 py-1.5 text-xs font-semibold text-hall disabled:opacity-40"
          >
            {busy ? 'Saving…' : mode === 'create' ? 'Create council' : 'Save changes'}
          </button>
        </div>
      </div>

      {status && (
        <p
          role={status.tone === 'error' ? 'alert' : 'status'}
          data-testid="editor-status"
          className={`panel px-4 py-2 text-sm ${status.tone === 'error' ? 'text-danger' : 'text-success'}`}
        >
          {status.text}
        </p>
      )}

      {issueCount > 0 && (
        <details className="panel px-4 py-2 text-sm" open={issueCount <= 8}>
          <summary className="cursor-pointer text-danger">
            {issueCount} {issueCount === 1 ? 'issue' : 'issues'} before this council can be saved
          </summary>
          <ul className="mt-2 flex flex-col gap-1" data-testid="editor-issues">
            {issues.issues.map((issue, i) => (
              <li key={`${issue.path}:${i}`}>
                <button
                  type="button"
                  onClick={() => jumpTo(issue.path)}
                  className="text-left text-xs text-muted hover:text-ink"
                >
                  <span className="font-mono text-faint">{issue.path || '(council)'}</span> —{' '}
                  {issue.message}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-tab-${tab}`}>
        {tab === 'json' ? (
          <div className="panel flex flex-col gap-2 p-3">
            <label htmlFor={`${uid}-json`} className="text-xs text-muted">
              Council JSON (schema version 1)
            </label>
            <textarea
              id={`${uid}-json`}
              data-testid="json-editor"
              value={jsonText}
              spellCheck={false}
              onChange={(e) => editJson(e.target.value)}
              aria-invalid={json?.ok === false || undefined}
              className="min-h-[60dvh] w-full rounded-md border border-line bg-panel-solid p-3 font-mono text-xs leading-relaxed text-ink focus:border-accent-strong focus:outline-none"
            />
            {json && !json.ok && (
              <p role="alert" className="text-xs text-danger" data-testid="json-error">
                {json.message}
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <section
              className="panel grid gap-3 p-4 sm:grid-cols-[minmax(0,16rem)_1fr]"
              aria-label="Council"
            >
              <TextField
                label="Council name"
                path="name"
                value={draft.name}
                onChange={(v) => edit(setAt(draft, ['name'], v))}
                issues={issues}
              />
              <TextField
                label="Council id"
                path="id"
                value={draft.id}
                onChange={(v) => edit(setAt(draft, ['id'], v))}
                issues={issues}
                disabled={mode === 'edit'}
                hint={
                  mode === 'edit'
                    ? 'A saved council keeps its id.'
                    : 'Lowercase slug, e.g. "launch-review".'
                }
                mono
                className="sm:col-start-1"
              />
              <TextField
                label="Description"
                path="description"
                value={draft.description}
                onChange={(v) => edit(setAt(draft, ['description'], v))}
                issues={issues}
                multiline
                className="sm:col-start-2 sm:row-span-2 sm:row-start-1"
              />
            </section>

            <section
              className="panel grid gap-3 p-4 sm:grid-cols-2"
              aria-labelledby={`${uid}-models`}
            >
              <div className="sm:col-span-2">
                <h2 id={`${uid}-models`} className="font-display text-sm font-semibold text-ink">
                  Models
                </h2>
                <p className="text-xs text-faint">
                  The council's defaults. A member or sub-agent can pick its own model below;
                  anything left on "inherit" uses your account default from Settings.
                </p>
              </div>
              <ModelPicker
                id={fieldId('models.member')}
                label="Members' model"
                value={draft.models?.member ?? null}
                onChange={(v) => edit(setCouncilModel(draft, 'member', v))}
                inheritLabel="Your default model"
                errors={issues.at('models.member')}
              />
              <ModelPicker
                id={fieldId('models.subAgent')}
                label="Sub-agents' model"
                value={draft.models?.subAgent ?? null}
                onChange={(v) => edit(setCouncilModel(draft, 'subAgent', v))}
                inheritLabel="Your default model"
                hint="Sub-agents run many short checks; a fast, cheap model suits them."
                errors={issues.at('models.subAgent')}
              />
            </section>

            <section
              className="panel grid gap-3 p-4 sm:grid-cols-2"
              aria-labelledby={`${uid}-head`}
              data-testid="head-editor"
            >
              <div className="sm:col-span-2" id={fieldId('head')} tabIndex={-1}>
                <h2 id={`${uid}-head`} className="font-display text-sm font-semibold text-ink">
                  Head of Council
                </h2>
                <p className="text-xs text-faint">
                  Runs each session for you: answers your questions in a private chat, summarises,
                  asks members and runs the floor. It is not a member and has no lane.
                </p>
              </div>
              <TextField
                label="Head's name"
                path="head.name"
                value={draft.head?.name ?? ''}
                onChange={(v) => edit(setHeadName(draft, v))}
                issues={issues}
                placeholder={DEFAULT_HEAD_NAME}
              />
              <ModelPicker
                id={fieldId('head.model')}
                label="Head's model"
                value={draft.head?.model ?? null}
                onChange={(v) => edit(setHeadModel(draft, v))}
                inheritLabel={
                  draft.models?.member
                    ? `Members' model (${draft.models.member})`
                    : "Members' model (your default)"
                }
                errors={issues.at('head.model')}
              />
              <TextField
                label="Head's instructions (optional)"
                path="head.instructions"
                value={draft.head?.instructions ?? ''}
                onChange={(v) => edit(setHeadInstructions(draft, v))}
                issues={issues}
                multiline
                rows={3}
                placeholder="e.g. Push the council towards a decision; ask Security before anything ships."
                className="sm:col-span-2"
              />
            </section>

            <section
              className="panel grid gap-3 p-4 sm:grid-cols-2"
              aria-labelledby={`${uid}-web`}
              data-testid="web-editor"
            >
              <div className="sm:col-span-2">
                <h2 id={`${uid}-web`} className="font-display text-sm font-semibold text-ink">
                  Web
                </h2>
                <p className="text-xs text-faint">
                  Links you send in a session are always read and shared with every member.
                  Searching is extra: each search costs about 2 cents on your OpenRouter bill, and
                  it needs a live model (demo sessions run without it).
                </p>
              </div>
              <SelectField
                label="Web search"
                path="web.search"
                value={webSearchModeOf(draft)}
                onChange={(v) => edit(setWebSearch(draft, v as WebSearchMode))}
                issues={issues}
                options={WEB_SEARCH_MODES.map((mode) => ({
                  value: mode,
                  label: WEB_SEARCH_LABELS[mode],
                }))}
              />
              <p className="self-end text-xs text-muted" data-testid="web-search-hint">
                {WEB_SEARCH_HINT[webSearchModeOf(draft)]}
              </p>
            </section>

            <div className="flex items-center gap-2 px-1">
              <h2
                className="font-display text-sm font-semibold text-ink"
                id={fieldId('agents')}
                tabIndex={-1}
              >
                Members · {draft.agents.length}
              </h2>
              <span className="text-xs text-faint">
                {MIN_AGENTS}–{MAX_AGENTS}, each with 2–4 private sub-agents
              </span>
              <button
                type="button"
                onClick={() => setOpenAgents(new Set(draft.agents.map((_, i) => i)))}
                className="ml-auto text-xs text-muted hover:text-ink"
              >
                Expand all
              </button>
              <button
                type="button"
                onClick={() => setOpenAgents(new Set())}
                className="text-xs text-muted hover:text-ink"
              >
                Collapse all
              </button>
            </div>
            {draft.agents.map((_, i) => (
              <AgentEditor
                // Index keys: ids are editable, and order is the identity here.
                key={i}
                draft={draft}
                index={i}
                issues={issues}
                onChange={edit}
                canRemove={draft.agents.length > MIN_AGENTS}
                onRemove={() => {
                  edit(removeAgent(draft, i));
                  setOpenAgents(new Set());
                }}
                open={openAgents.has(i)}
                onToggle={(o) =>
                  setOpenAgents((s) => {
                    const next = new Set(s);
                    if (o) next.add(i);
                    else next.delete(i);
                    return next;
                  })
                }
              />
            ))}
            <button
              type="button"
              disabled={draft.agents.length >= MAX_AGENTS}
              onClick={() => {
                edit(addAgent(draft));
                setOpenAgents(new Set([draft.agents.length]));
              }}
              className="panel border-dashed px-4 py-3 text-sm text-muted hover:text-ink disabled:opacity-40"
            >
              + Add member
            </button>
          </div>
        )}
      </div>

      {mode === 'edit' && onDelete && (
        <section className="panel flex flex-wrap items-center gap-3 border-danger/30 px-4 py-3">
          <p className="flex-1 text-sm text-muted">
            Deleting removes this council. Past sessions keep their own copy and stay readable.
          </p>
          {confirmDelete ? (
            <>
              <button type="button" onClick={() => setConfirmDelete(false)} className={GHOST}>
                Keep it
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void remove()}
                className="rounded-md bg-danger px-3 py-1.5 text-xs font-semibold text-hall disabled:opacity-40"
              >
                Delete for good
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="rounded-md border border-danger/50 px-3 py-1.5 text-xs text-danger hover:border-danger"
            >
              Delete council…
            </button>
          )}
        </section>
      )}
    </div>
  );
}

const GHOST =
  'rounded-md border border-line px-3 py-1.5 text-xs text-muted hover:border-line-strong hover:text-ink';
