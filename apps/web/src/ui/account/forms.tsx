import { useId, type InputHTMLAttributes, type ReactNode } from 'react';

/** A labelled input with its own error and hint lines, for the account pages. */
export function FormField({
  label,
  error,
  hint,
  ...input
}: { label: string; error?: string | undefined; hint?: ReactNode } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'className'
>) {
  const id = useId();
  const describedBy = [error ? `${id}-err` : '', hint ? `${id}-hint` : ''].filter(Boolean);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-muted">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy.join(' ') || undefined}
        className={`w-full rounded-md border bg-panel-solid px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent-strong focus:outline-none ${
          error ? 'border-danger/70' : 'border-line'
        }`}
        {...input}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-[11px] text-faint">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} className="text-[11px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
