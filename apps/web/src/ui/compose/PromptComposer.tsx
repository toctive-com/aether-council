import type { SessionMode } from '@aether/shared';
import { useNavigate } from '@tanstack/react-router';
import { useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ApiRequestError, createSession } from '../../net/api';
import { MODE_LABEL } from '../labels';
import { LinkHint } from '../sources/LinkHint';
import { SAMPLE_PROMPTS } from './samples';

const MAX_PROMPT = 4000;

export interface PromptComposerProps {
  councilId: string;
  councilName: string;
  mode: SessionMode;
  onModeChange: (mode: SessionMode) => void;
  /** Whether sessions started here read the prompt's links (signed in); unknown = no hint. */
  readsLinks?: boolean | undefined;
  className?: string;
}

/** Docked composer: write or pick a sample prompt and convene the council. */
export function PromptComposer({
  councilId,
  councilName,
  mode,
  onModeChange,
  readsLinks,
  className = '',
}: PromptComposerProps) {
  const navigate = useNavigate();
  const id = useId();
  const [text, setText] = useState('');
  const [startPaused, setStartPaused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = text.trim();
  const canSubmit = trimmed.length > 0 && trimmed.length <= MAX_PROMPT && !submitting;

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const detail = await createSession({
        councilId,
        mode,
        prompt: trimmed,
        ...(startPaused ? { pacing: { paused: true } } : {}),
      });
      await navigate({ to: '/sessions/$sessionId', params: { sessionId: detail.session.id } });
    } catch (err) {
      setError(
        err instanceof ApiRequestError
          ? [err.message, ...err.issues.map((i) => i.message)].join(' ')
          : 'The council could not be convened. Try again.',
      );
      setSubmitting(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void submit();
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      aria-label="Ask the council"
      className={`panel flex flex-col gap-3 p-3 sm:p-4 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold tracking-[0.14em] text-faint uppercase">Try</span>
        {SAMPLE_PROMPTS.map((sample) => (
          <button
            key={sample.label}
            type="button"
            onClick={() => {
              onModeChange(sample.mode);
              setText(sample.text);
            }}
            className="rounded-full border border-line px-3 py-1 text-xs text-muted transition-colors hover:border-line-strong hover:text-ink"
          >
            {sample.label}
          </button>
        ))}
      </div>
      <label htmlFor={`${id}-prompt`} className="sr-only">
        Prompt for the {councilName}
      </label>
      <textarea
        id={`${id}-prompt`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        rows={3}
        maxLength={MAX_PROMPT}
        placeholder={`Bring a problem, a debate or a goal to the ${councilName}…`}
        className="min-h-20 w-full resize-y rounded-lg border border-line bg-hall/60 px-3 py-2 text-sm leading-relaxed text-ink placeholder:text-faint focus:border-accent-strong focus:outline-none"
      />
      <LinkHint text={text} readsLinks={readsLinks} className="-mt-1" />
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={startPaused}
            onChange={(e) => setStartPaused(e.target.checked)}
            className="accent-[var(--color-accent-strong)]"
          />
          Start paused
        </label>
        <span className="text-xs text-faint tabular-nums">
          {trimmed.length}/{MAX_PROMPT}
        </span>
        <span className="ml-auto hidden text-xs text-faint sm:inline">Ctrl/⌘ + Enter</span>
        <button
          type="submit"
          disabled={!canSubmit}
          className="rounded-lg bg-accent-strong px-4 py-2 text-sm font-semibold text-hall transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
        >
          {submitting ? 'Convening…' : `Convene · ${MODE_LABEL[mode]}`}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
