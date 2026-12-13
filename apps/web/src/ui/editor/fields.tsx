import type { ReactNode } from 'react';
import { fieldId, type IssueIndex } from './issues';

const INPUT =
  'w-full rounded-md border bg-panel-solid px-2.5 py-1.5 text-sm text-ink placeholder:text-faint focus:border-accent-strong focus:outline-none disabled:opacity-60';

export interface TextFieldProps {
  label: string;
  path: string;
  value: string;
  onChange: (value: string) => void;
  issues: IssueIndex;
  multiline?: boolean;
  disabled?: boolean;
  hint?: string;
  mono?: boolean;
  placeholder?: string;
  /** Visible lines of a multiline field. */
  rows?: number;
  className?: string;
}

/** Labelled input whose validation messages (by config path) show underneath. */
export function TextField({
  label,
  path,
  value,
  onChange,
  issues,
  multiline = false,
  disabled = false,
  hint,
  mono = false,
  placeholder,
  rows = 2,
  className = '',
}: TextFieldProps) {
  const id = fieldId(path);
  const errors = issues.at(path);
  const describedBy = [errors.length ? `${id}-err` : '', hint ? `${id}-hint` : '']
    .filter(Boolean)
    .join(' ');
  const props = {
    id,
    value,
    disabled,
    placeholder,
    'aria-invalid': errors.length > 0 || undefined,
    'aria-describedby': describedBy || undefined,
    className: `${INPUT} ${mono ? 'font-mono text-xs' : ''} ${errors.length ? 'border-danger/70' : 'border-line'}`,
  };
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <label htmlFor={id} className="text-xs text-muted">
        {label}
      </label>
      {multiline ? (
        <textarea {...props} rows={rows} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input {...props} type="text" onChange={(e) => onChange(e.target.value)} />
      )}
      {hint && (
        <p id={`${id}-hint`} className="text-[11px] text-faint">
          {hint}
        </p>
      )}
      <FieldErrors id={`${id}-err`} messages={errors} />
    </div>
  );
}

export function SelectField({
  label,
  path,
  value,
  onChange,
  issues,
  options,
  className = '',
}: {
  label: string;
  path: string;
  value: string;
  onChange: (value: string) => void;
  issues: IssueIndex;
  options: readonly { value: string; label: string }[];
  className?: string;
}) {
  const id = fieldId(path);
  const errors = issues.at(path);
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <label htmlFor={id} className="text-xs text-muted">
        {label}
      </label>
      <select
        id={id}
        value={value}
        aria-invalid={errors.length > 0 || undefined}
        aria-describedby={errors.length ? `${id}-err` : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={`${INPUT} ${errors.length ? 'border-danger/70' : 'border-line'}`}
      >
        {!options.some((o) => o.value === value) && <option value={value}>{value || '—'}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <FieldErrors id={`${id}-err`} messages={errors} />
    </div>
  );
}

export function FieldErrors({ id, messages }: { id: string; messages: readonly string[] }) {
  if (messages.length === 0) return null;
  return (
    <ul id={id} className="text-[11px] text-danger">
      {messages.map((m) => (
        <li key={m}>{m}</li>
      ))}
    </ul>
  );
}

/** Small titled group inside a member's section. */
export function Group({
  title,
  action,
  children,
  path,
  issues,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  /** Path of the list itself, for list-level messages ("needs at least one…"). */
  path?: string;
  issues?: IssueIndex;
}) {
  const errors = path && issues ? issues.at(path) : [];
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 rounded-lg border border-line p-3">
      <legend className="flex w-full items-center gap-2 px-1 text-xs font-semibold tracking-[0.12em] text-faint uppercase">
        {title}
      </legend>
      {children}
      {action}
      {path && <FieldErrors id={`${fieldId(path)}-err`} messages={errors} />}
    </fieldset>
  );
}

export function SmallButton({
  children,
  onClick,
  disabled,
  tone = 'default',
  label,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'default' | 'danger';
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={`self-start rounded-md border px-2.5 py-1 text-xs disabled:opacity-40 ${
        tone === 'danger'
          ? 'border-danger/40 text-danger hover:border-danger'
          : 'border-line text-muted hover:border-line-strong hover:text-ink'
      }`}
    >
      {children}
    </button>
  );
}
