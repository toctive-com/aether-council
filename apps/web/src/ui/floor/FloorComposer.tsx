import { suggestMentions, type AgentId, type CouncilIndex } from '@aether/shared';
import { useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  activeMentionQuery,
  applyMention,
  previewResponders,
  type MentionQuery,
} from './mention-input';
import { LinkHint } from '../sources/LinkHint';

const MAX_MESSAGE = 4000;

export interface FloorComposerProps {
  index: CouncilIndex;
  spotlightAgentId: AgentId | null;
  /** False while the council answers or the session cannot take messages. */
  enabled: boolean;
  /** Resolves true when the server accepted the message (the draft is then cleared). */
  onSend: (text: string) => Promise<boolean>;
  /** Whether this session reads the links in messages; unknown = no hint. */
  readsLinks?: boolean | undefined;
}

/** Message box for the open floor, with `@mention` autocomplete and a "who answers" preview. */
export function FloorComposer({
  index,
  spotlightAgentId,
  enabled,
  onSend,
  readsLinks,
}: FloorComposerProps) {
  const id = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [mention, setMention] = useState<MentionQuery | null>(null);
  const [active, setActive] = useState(0);
  const [sending, setSending] = useState(false);

  const suggestions = useMemo(
    () => (mention ? suggestMentions(index, mention.query).slice(0, 8) : []),
    [index, mention],
  );
  const open = suggestions.length > 0;
  const trimmed = text.trim();
  const preview = previewResponders(index, spotlightAgentId, trimmed);
  const { responders } = preview;
  // A handle still being typed is not a mistake yet.
  const unresolved = preview.unresolved.filter((u) => u !== mention?.query.toLowerCase());
  const canSend = enabled && !sending && trimmed.length > 0 && trimmed.length <= MAX_MESSAGE;

  const track = (value: string, caret: number) => {
    setText(value);
    setMention(activeMentionQuery(value, caret));
    setActive(0);
  };

  const choose = (handle: string) => {
    const el = inputRef.current;
    if (!mention || !el) return;
    const caret = el.selectionStart;
    const next = applyMention(text, mention, caret, handle);
    setText(next.text);
    setMention(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSend) return;
    setSending(true);
    const accepted = await onSend(trimmed);
    setSending(false);
    if (accepted) {
      setText('');
      setMention(null);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive((i) => (i + step + suggestions.length) % suggestions.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        choose(suggestions[active]!.handle);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMention(null);
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  const names = responders.map((r) => index.agent(r)?.name ?? r);
  const audience =
    responders.length === index.agentIds.length && responders.length > 2
      ? 'the whole council'
      : names.join(', then ');

  return (
    <form
      onSubmit={(e) => void submit(e)}
      aria-label="Message the council"
      className="flex flex-col gap-1.5"
    >
      <div className="relative">
        <label htmlFor={`${id}-input`} className="sr-only">
          Message
        </label>
        <textarea
          ref={inputRef}
          id={`${id}-input`}
          data-testid="floor-input"
          rows={2}
          value={text}
          disabled={!enabled}
          maxLength={MAX_MESSAGE}
          placeholder={
            enabled
              ? spotlightAgentId
                ? `Ask ${index.agent(spotlightAgentId)?.name ?? 'them'}… (@ to bring someone in)`
                : 'Ask the council… (@ to address members, @all for everyone)'
              : 'The council is answering…'
          }
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-mentions`}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${id}-opt-${active}` : undefined}
          onChange={(e) => track(e.target.value, e.target.selectionStart)}
          onSelect={(e) => setMention(activeMentionQuery(text, e.currentTarget.selectionStart))}
          onBlur={() => setMention(null)}
          onKeyDown={onKeyDown}
          className="w-full resize-none rounded-lg border border-line bg-panel-solid px-3 py-2 pr-20 text-sm text-ink placeholder:text-faint focus:border-accent-strong focus:outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={!canSend}
          className="absolute right-2 bottom-2.5 rounded-md bg-accent-strong px-3 py-1 text-xs font-semibold text-hall transition-opacity disabled:opacity-40"
        >
          {sending ? 'Sending…' : 'Send'}
        </button>
        {open && (
          <ul
            id={`${id}-mentions`}
            role="listbox"
            aria-label="Mention a member"
            className="absolute bottom-full left-0 z-20 mb-1 max-h-60 w-72 overflow-y-auto rounded-lg border border-line-strong bg-panel-raised p-1 shadow-xl"
          >
            {suggestions.map((s, i) => (
              <li
                key={s.mention}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                // Keep focus in the textarea: choose on mousedown, before blur closes the list.
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(s.handle);
                }}
                className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm ${
                  i === active ? 'bg-accent-soft text-ink' : 'text-muted'
                }`}
              >
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: index.agent(s.mention)?.color ?? 'var(--color-accent)' }}
                />
                <span className="min-w-0 flex-1 truncate">{s.label}</span>
                <span className="text-xs text-faint">@{s.handle}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-xs text-faint" data-testid="floor-audience" aria-live="polite">
        {trimmed.length > 0 && (
          <>
            Answering: <span className="text-muted">{audience}</span>
            {unresolved.length > 0 && (
              <span className="text-status-flagged">
                {' '}
                · no member called {unresolved.map((u) => `@${u}`).join(', ')}
              </span>
            )}
          </>
        )}
        {trimmed.length === 0 && 'Enter to send · Shift+Enter for a new line'}
      </p>
      <LinkHint text={text} readsLinks={readsLinks} />
    </form>
  );
}
