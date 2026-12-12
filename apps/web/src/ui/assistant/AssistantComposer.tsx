import { MAX_ASSISTANT_MESSAGE_LENGTH } from '@aether/shared';
import { useId, type FormEvent, type KeyboardEvent } from 'react';
import { ASSISTANT_COMPOSER_ID } from './dom-ids';

/** The counter appears once a message is this close to the limit. */
const COUNTER_FROM = MAX_ASSISTANT_MESSAGE_LENGTH - 400;

export interface AssistantComposerProps {
  /** The draft lives with the caller, so it survives closing the panel or switching views. */
  draft: string;
  onDraftChange: (draft: string) => void;
  sending: boolean;
  /** Sends the text; resolves true when it was accepted (the draft is then cleared). */
  onSend: (text: string) => Promise<boolean>;
}

/** Message box: Enter sends, Shift+Enter breaks the line. Typing stays possible while sending. */
export function AssistantComposer({
  draft,
  onDraftChange,
  sending,
  onSend,
}: AssistantComposerProps) {
  const hintId = useId();
  const counterId = useId();
  const canSend = !sending && draft.trim() !== '';
  const showCounter = draft.length >= COUNTER_FROM;

  const submit = () => {
    if (!canSend) return;
    const text = draft;
    onDraftChange('');
    // On failure the message stays in the conversation as "not sent", with a retry.
    void onSend(text);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-1.5" data-testid="assistant-composer">
      <label htmlFor={ASSISTANT_COMPOSER_ID} className="sr-only">
        Message the assistant
      </label>
      <div className="flex items-end gap-2 rounded-xl border border-line bg-hall/60 p-1.5 focus-within:border-accent-strong">
        <textarea
          id={ASSISTANT_COMPOSER_ID}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          maxLength={MAX_ASSISTANT_MESSAGE_LENGTH}
          placeholder="Ask, or tell the assistant what to change…"
          aria-describedby={showCounter ? `${hintId} ${counterId}` : hintId}
          className="max-h-40 min-h-11 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-ink placeholder:text-faint focus:outline-none [field-sizing:content]"
        />
        <button
          type="submit"
          disabled={!canSend}
          className="shrink-0 rounded-lg bg-accent-strong px-3 py-2 text-sm font-semibold text-hall hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          Send
        </button>
      </div>
      <div className="flex items-center gap-2 px-1 text-[11px] text-faint">
        <span id={hintId}>Enter to send · Shift+Enter for a new line</span>
        {showCounter && (
          <span
            id={counterId}
            className={`ml-auto tabular-nums ${
              draft.length >= MAX_ASSISTANT_MESSAGE_LENGTH ? 'text-danger' : ''
            }`}
          >
            {draft.length.toLocaleString()} / {MAX_ASSISTANT_MESSAGE_LENGTH.toLocaleString()}
          </span>
        )}
      </div>
    </form>
  );
}
