import { AVATAR_SHAPES, MAX_SUB_AGENTS, MIN_SUB_AGENTS, SUB_AGENT_KINDS } from '@aether/shared';
import {
  addOutRule,
  addScopeItem,
  addSubAgent,
  removeOutRule,
  removeScopeItem,
  removeSubAgent,
  renameAgent,
  renameTag,
  setAgentModel,
  setAt,
  setSubAgentModel,
  toggleSubAgentTag,
  toggleWatch,
  type CouncilDraft,
} from './council-draft';
import { useState } from 'react';
import { ModelPicker } from '../models/ModelPicker';
import { FieldErrors, Group, SelectField, SmallButton, TextField } from './fields';
import { fieldId, type IssueIndex } from './issues';

export interface AgentEditorProps {
  draft: CouncilDraft;
  index: number;
  issues: IssueIndex;
  onChange: (draft: CouncilDraft) => void;
  onRemove: () => void;
  canRemove: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
}

/** One member: identity, lane (in / out of scope), watches and private sub-agents. */
export function AgentEditor({
  draft,
  index,
  issues,
  onChange,
  onRemove,
  canRemove,
  open,
  onToggle,
}: AgentEditorProps) {
  const agent = draft.agents[index]!;
  const base = `agents.${index}`;
  const set = (rel: (string | number)[], value: unknown) =>
    onChange(setAt(draft, ['agents', index, ...rel], value));
  const problems = issues.countUnder(base);
  const ownTags = agent.scope.in.map((s) => s.tag);
  const others = draft.agents.map((a, i) => ({ a, i })).filter(({ i }) => i !== index);
  const inherit = (model: string | undefined) =>
    model ? `Council model (${model})` : 'Council default';

  return (
    <details
      open={open}
      onToggle={(e) => onToggle(e.currentTarget.open)}
      data-testid="agent-editor"
      className="panel group overflow-hidden"
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3">
        <span
          aria-hidden
          className="size-3 shrink-0 rounded-full"
          style={{ background: agent.color }}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-ink">
            {agent.name || 'Unnamed member'}
          </span>
          <span className="block truncate text-xs text-faint">
            {agent.id} · {agent.scope.in.length} in scope · {agent.subAgents.length} sub-agents
          </span>
        </span>
        {problems > 0 && (
          <span className="rounded-full bg-danger/15 px-2 py-0.5 text-[11px] text-danger">
            {problems} {problems === 1 ? 'issue' : 'issues'}
          </span>
        )}
        <span aria-hidden className="text-faint transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>

      {open && (
        <div className="flex flex-col gap-3 border-t border-line px-4 py-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <TextField
              label="Name"
              path={`${base}.name`}
              value={agent.name}
              onChange={(v) => set(['name'], v)}
              issues={issues}
            />
            <TextField
              label="Id (used in @mentions)"
              path={`${base}.id`}
              value={agent.id}
              onChange={(v) => onChange(renameAgent(draft, index, v))}
              issues={issues}
              mono
            />
            <TextField
              label="Role title"
              path={`${base}.roleTitle`}
              value={agent.roleTitle}
              onChange={(v) => set(['roleTitle'], v)}
              issues={issues}
            />
            <div className="grid grid-cols-[auto_1fr] gap-2">
              <ColorField
                path={`${base}.color`}
                value={agent.color}
                onChange={(v) => set(['color'], v)}
                issues={issues}
              />
              <SelectField
                label="Silhouette"
                path={`${base}.avatar.shape`}
                value={agent.avatar.shape}
                onChange={(v) => set(['avatar', 'shape'], v)}
                issues={issues}
                options={AVATAR_SHAPES.map((s) => ({ value: s, label: s }))}
              />
            </div>
          </div>
          <ModelPicker
            id={fieldId(`${base}.model`)}
            label="Model"
            value={agent.model ?? null}
            onChange={(v) => onChange(setAgentModel(draft, index, v))}
            inheritLabel={inherit(draft.models?.member)}
            errors={issues.at(`${base}.model`)}
            className="sm:max-w-md"
          />
          <TextField
            label="Scope summary"
            path={`${base}.scope.summary`}
            value={agent.scope.summary}
            onChange={(v) => set(['scope', 'summary'], v)}
            issues={issues}
            multiline
          />

          <Group
            title={`In scope · ${agent.scope.in.length}`}
            path={`${base}.scope.in`}
            issues={issues}
            action={
              <SmallButton onClick={() => onChange(addScopeItem(draft, index))}>
                + Add scope item
              </SmallButton>
            }
          >
            {agent.scope.in.map((item, k) => (
              <div
                key={k}
                data-testid="scope-item"
                className="grid items-start gap-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,12rem)_1fr_auto]"
              >
                <TextField
                  label="Tag"
                  path={`${base}.scope.in.${k}.tag`}
                  value={item.tag}
                  onChange={(v) => onChange(renameTag(draft, index, k, v))}
                  issues={issues}
                  mono
                />
                <TextField
                  label="Label"
                  path={`${base}.scope.in.${k}.label`}
                  value={item.label}
                  onChange={(v) => set(['scope', 'in', k, 'label'], v)}
                  issues={issues}
                />
                <SignalsField
                  path={`${base}.scope.in.${k}.signals`}
                  signals={item.signals}
                  onChange={(v) => set(['scope', 'in', k, 'signals'], v)}
                  issues={issues}
                />
                <div className="pt-5">
                  <SmallButton
                    tone="danger"
                    label={`Remove scope item ${item.label || item.tag}`}
                    disabled={agent.scope.in.length <= 1}
                    onClick={() => onChange(removeScopeItem(draft, index, k))}
                  >
                    Remove
                  </SmallButton>
                </div>
                <ListErrors issues={issues} path={`${base}.scope.in.${k}.signals`} prefix />
              </div>
            ))}
          </Group>

          <Group
            title={`Out of scope · ${agent.scope.out.length}`}
            action={
              <SmallButton
                disabled={others.length === 0}
                onClick={() => onChange(addOutRule(draft, index))}
              >
                + Add out-of-scope rule
              </SmallButton>
            }
          >
            {agent.scope.out.length === 0 && (
              <p className="text-xs text-faint">
                No explicit rules; anything outside the lane is still deferred.
              </p>
            )}
            {agent.scope.out.map((rule, k) => (
              <div
                key={k}
                className="grid items-start gap-2 sm:grid-cols-[1fr_minmax(0,14rem)_auto]"
              >
                <TextField
                  label="Topic"
                  path={`${base}.scope.out.${k}.topic`}
                  value={rule.topic}
                  onChange={(v) => set(['scope', 'out', k, 'topic'], v)}
                  issues={issues}
                />
                <SelectField
                  label="Defers to"
                  path={`${base}.scope.out.${k}.deferTo`}
                  value={rule.deferTo}
                  onChange={(v) => set(['scope', 'out', k, 'deferTo'], v)}
                  issues={issues}
                  options={others.map(({ a }) => ({ value: a.id, label: a.name || a.id }))}
                />
                <div className="pt-5">
                  <SmallButton
                    tone="danger"
                    label={`Remove rule ${rule.topic}`}
                    onClick={() => onChange(removeOutRule(draft, index, k))}
                  >
                    Remove
                  </SmallButton>
                </div>
              </div>
            ))}
          </Group>

          <Group title={`Watches · ${agent.watches.length}`}>
            <p className="text-xs text-faint">
              Tags owned by other members whose claims affect this lane. A member may only
              cross-examine, or raise a hand, on what it watches.
            </p>
            <div className="flex flex-col gap-1.5">
              {others.map(({ a }) => (
                <div key={a.id} className="flex flex-wrap items-center gap-1.5">
                  <span className="w-40 shrink-0 truncate text-xs text-muted">
                    {a.name || a.id}
                  </span>
                  {a.scope.in.map((s) => (
                    <TagToggle
                      key={s.tag}
                      tag={s.tag}
                      on={agent.watches.includes(s.tag)}
                      onToggle={() => onChange(toggleWatch(draft, index, s.tag))}
                    />
                  ))}
                </div>
              ))}
            </div>
            <ListErrors issues={issues} path={`${base}.watches`} prefix />
          </Group>

          <Group
            title={`Private sub-agents · ${agent.subAgents.length}`}
            path={`${base}.subAgents`}
            issues={issues}
            action={
              <SmallButton
                disabled={agent.subAgents.length >= MAX_SUB_AGENTS}
                onClick={() => onChange(addSubAgent(draft, index))}
              >
                + Add sub-agent ({agent.subAgents.length}/{MAX_SUB_AGENTS})
              </SmallButton>
            }
          >
            {agent.subAgents.map((sub, k) => {
              const sp = `${base}.subAgents.${k}`;
              return (
                <div
                  key={k}
                  data-testid="subagent-editor"
                  className="flex flex-col gap-2 rounded-md border border-line/70 p-2.5"
                >
                  <div className="grid items-start gap-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,12rem)_minmax(0,9rem)_auto]">
                    <TextField
                      label="Sub-agent name"
                      path={`${sp}.name`}
                      value={sub.name}
                      onChange={(v) => set(['subAgents', k, 'name'], v)}
                      issues={issues}
                    />
                    <TextField
                      label="Id"
                      path={`${sp}.id`}
                      value={sub.id}
                      onChange={(v) => set(['subAgents', k, 'id'], v)}
                      issues={issues}
                      mono
                    />
                    <SelectField
                      label="Kind"
                      path={`${sp}.kind`}
                      value={sub.kind}
                      onChange={(v) => set(['subAgents', k, 'kind'], v)}
                      issues={issues}
                      options={SUB_AGENT_KINDS.map((s) => ({ value: s, label: s }))}
                    />
                    <div className="pt-5">
                      <SmallButton
                        tone="danger"
                        label={`Remove sub-agent ${sub.name || sub.id}`}
                        disabled={agent.subAgents.length <= MIN_SUB_AGENTS}
                        onClick={() => onChange(removeSubAgent(draft, index, k))}
                      >
                        Remove
                      </SmallButton>
                    </div>
                  </div>
                  <div className="grid items-start gap-2 lg:grid-cols-[1fr_minmax(0,20rem)]">
                    <TextField
                      label="Task"
                      path={`${sp}.task`}
                      value={sub.task}
                      onChange={(v) => set(['subAgents', k, 'task'], v)}
                      issues={issues}
                    />
                    <ModelPicker
                      id={fieldId(`${sp}.model`)}
                      label="Model"
                      value={sub.model ?? null}
                      onChange={(v) => onChange(setSubAgentModel(draft, index, k, v))}
                      inheritLabel={inherit(draft.models?.subAgent)}
                      errors={issues.at(`${sp}.model`)}
                    />
                  </div>
                  <div
                    className="flex flex-wrap items-center gap-1.5"
                    id={fieldId(`${sp}.scopeTags`)}
                  >
                    <span className="text-xs text-muted">Covers</span>
                    {ownTags.map((tag) => (
                      <TagToggle
                        key={tag}
                        tag={tag}
                        on={sub.scopeTags.includes(tag)}
                        onToggle={() => onChange(toggleSubAgentTag(draft, index, k, tag))}
                      />
                    ))}
                  </div>
                  <ListErrors issues={issues} path={`${sp}.scopeTags`} prefix />
                </div>
              );
            })}
          </Group>

          <div className="flex justify-end">
            <SmallButton tone="danger" disabled={!canRemove} onClick={onRemove}>
              Remove {agent.name || 'member'}
            </SmallButton>
          </div>
        </div>
      )}
    </details>
  );
}

function ColorField({
  path,
  value,
  onChange,
  issues,
}: {
  path: string;
  value: string;
  onChange: (v: string) => void;
  issues: IssueIndex;
}) {
  const id = fieldId(path);
  const valid = /^#[0-9a-fA-F]{6}$/.test(value);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-muted">
        Colour
      </label>
      <input
        id={id}
        type="color"
        value={valid ? value : '#000000'}
        onChange={(e) => onChange(e.target.value)}
        className="h-[34px] w-12 cursor-pointer rounded-md border border-line bg-panel-solid p-1"
      />
      <FieldErrors id={`${id}-err`} messages={issues.at(path)} />
    </div>
  );
}

function TagToggle({ tag, on, onToggle }: { tag: string; on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      className={`rounded-full border px-2 py-0.5 font-mono text-[11px] ${
        on
          ? 'border-accent-strong bg-accent-soft text-ink'
          : 'border-line text-faint hover:text-muted'
      }`}
    >
      {tag}
    </button>
  );
}

/** Messages for a list's items (e.g. `…signals.2`), which have no input of their own. */
function ListErrors({
  issues,
  path,
  prefix,
}: {
  issues: IssueIndex;
  path: string;
  prefix?: boolean;
}) {
  const messages = prefix
    ? issues.issues.filter((i) => i.path.startsWith(`${path}.`)).map((i) => i.message)
    : issues.at(path);
  return <FieldErrors id={`${fieldId(path)}-items-err`} messages={[...new Set(messages)]} />;
}

const cleanSignals = (list: readonly string[]) =>
  list
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x.length > 0)
    .join(',');

/**
 * Keywords edited as one comma-separated line. The text is kept as typed (spaces, a
 * trailing comma) and only re-derived from the config when it changes from elsewhere,
 * such as the JSON tab or an import.
 */
function SignalsField({
  path,
  signals,
  onChange,
  issues,
}: {
  path: string;
  signals: readonly string[];
  onChange: (signals: string[]) => void;
  issues: IssueIndex;
}) {
  const [text, setText] = useState(() => signals.join(', '));
  const [pushed, setPushed] = useState<readonly string[]>(signals);
  if (pushed !== signals) {
    // Changed outside this field: adopt it unless it already says the same thing.
    setPushed(signals);
    if (cleanSignals(signals) !== cleanSignals(text.split(','))) setText(signals.join(', '));
  }
  return (
    <TextField
      label="Signal keywords (comma-separated)"
      path={path}
      value={text}
      onChange={(v) => {
        const pieces = v.split(',');
        setText(v);
        setPushed(pieces);
        onChange(pieces);
      }}
      issues={issues}
    />
  );
}
