import {
  SOURCE_ID_PATTERN,
  headNameOf,
  type CouncilIndex,
  type HeadChatEntry,
  type MessageId,
  type SessionView,
} from '@aether/shared';
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { HeadGlyph } from '../transcript/TranscriptEntry';
import { LinkHint } from '../sources/LinkHint';
import { SourceChip, SourceChips } from '../sources/SourceChip';
import { sourceLookup } from '../sources/sources';
import { HEAD_QUICK_PROMPTS, splitCitations } from './citations';

const MAX_MESSAGE = 4000;

export interface HeadPanelProps {
  view: SessionView;
  index: CouncilIndex;
  /**
   * Sends a question; rejects with the reason when the server refuses it. Absent = read-only
   * (an ended session or a replay).
   */
  onAsk?: (text: string) => Promise<void>;
  /** Opens a cited transcript message. */
  onShowMessage: (messageId: MessageId) => void;
  /** Whether this session reads the links in questions; unknown = no hint. */
  readsLinks?: boolean | undefined;
  className?: string;
}

/**
 * The private chat with the Head of Council. Members never see it; what the Head does on
 * the floor for you shows up in the transcript as well.
 */
export function HeadPanel({
  view,
  index,
  onAsk,
  onShowMessage,
  readsLinks,
  className = '',
}: HeadPanelProps) {
  const id = useId();
  const name = headNameOf(view.council);
  const { chat, working } = view.head;
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<HTMLOListElement>(null);

  // Keep the newest message in view as the chat grows.
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [chat.length, working]);

  const busy = working || sending;
  const canAsk = onAsk !== undefined;
  const trimmed = text.trim();

  const ask = async (question: string) => {
    if (!onAsk || busy || question.trim().length === 0) return;
    setSending(true);
    setError(null);
    try {
      await onAsk(question.trim());
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : `${name} could not be reached.`);
    } finally {
      setSending(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void ask(trimmed);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void ask(trimmed);
    }
  };

  if (!canAsk && chat.length === 0) return null;

  return (
    <section
      aria-labelledby={`${id}-title`}
      data-testid="head-panel"
      data-working={working}
      className={`panel flex flex-col gap-3 p-3 sm:p-4 ${className}`}
    >
      <header className="flex items-start gap-2.5">
        <span className="mt-0.5 rounded-md border border-head/40 bg-head/10 p-1 text-head">
          <HeadGlyph className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-title`} className="font-display text-sm font-semibold text-ink">
            {name}
          </h2>
          <p className="text-xs text-muted">
            A private chat: members don&apos;t see it. Ask for a summary, who disagrees, or to put a
            question to a member or run the floor.
          </p>
        </div>
        {working && (
          <span
            role="status"
            data-testid="head-working"
            className="shrink-0 animate-pulse-soft rounded-full border border-head/40 px-2 py-0.5 text-[11px] text-head motion-reduce:animate-none"
          >
            Working…
          </span>
        )}
      </header>

      {chat.length > 0 && (
        <ol
          ref={logRef}
          role="log"
          aria-label={`Chat with ${name}`}
          aria-live="polite"
          className="flex max-h-[28rem] flex-col gap-2.5 overflow-y-auto pr-1"
        >
          {chat.map((message) => (
            <ChatMessage
              key={message.messageId}
              message={message}
              name={name}
              index={index}
              view={view}
              onShowMessage={onShowMessage}
            />
          ))}
        </ol>
      )}

      {canAsk && (
        <>
          <div className="flex flex-wrap gap-1.5" aria-label="Suggestions" role="group">
            {HEAD_QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={busy}
                onClick={() => void ask(prompt)}
                className="rounded-full border border-line px-2.5 py-1 text-xs text-muted hover:border-head/50 hover:text-ink disabled:opacity-40"
              >
                {prompt}
              </button>
            ))}
          </div>
          <form onSubmit={submit} className="flex flex-col gap-1.5">
            <div className="relative">
              <label htmlFor={`${id}-input`} className="sr-only">
                Message {name}
              </label>
              <textarea
                id={`${id}-input`}
                data-testid="head-input"
                rows={2}
                value={text}
                maxLength={MAX_MESSAGE}
                // Never disabled: that would drop keyboard focus on every question. You can
                // type the next one while the Head works; only sending waits.
                aria-describedby={busy ? `${id}-busy` : undefined}
                placeholder={busy ? `${name} is working…` : `Ask ${name}…`}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={onKeyDown}
                className="w-full resize-none rounded-lg border border-line bg-panel-solid px-3 py-2 pr-20 text-sm text-ink placeholder:text-faint focus:border-head focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={busy || trimmed.length === 0}
                className="absolute right-2 bottom-2.5 rounded-md bg-head px-3 py-1 text-xs font-semibold text-hall transition-opacity disabled:opacity-40"
              >
                {sending ? 'Sending…' : 'Ask'}
              </button>
            </div>
            {busy && (
              <p id={`${id}-busy`} className="sr-only">
                {name} is working; you can send once it has answered.
              </p>
            )}
            {error ? (
              <p role="alert" className="text-xs text-danger">
                {error}
              </p>
            ) : (
              <p className="text-xs text-faint">
                {view.provider.kind === 'mock'
                  ? 'Demo mode: fixed requests only. Say “help” for the list.'
                  : 'Enter to send · Shift+Enter for a new line'}
              </p>
            )}
            <LinkHint text={text} readsLinks={readsLinks} />
          </form>
        </>
      )}
    </section>
  );
}

function ChatMessage({
  message,
  name,
  index,
  view,
  onShowMessage,
}: {
  message: HeadChatEntry;
  name: string;
  index: CouncilIndex;
  view: SessionView;
  onShowMessage: (messageId: MessageId) => void;
}) {
  if (message.role === 'user') {
    return (
      <li
        data-testid="head-message"
        data-role="user"
        className="ml-auto max-w-[88%] rounded-2xl rounded-br-md border border-accent/30 bg-accent-soft px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap text-ink"
      >
        <span className="sr-only">You: </span>
        {message.text}
      </li>
    );
  }
  const known = (messageId: MessageId) => messageId in view.messageIndex;
  const parts = splitCitations(message.text);
  const sources = sourceLookup(view.sources);
  // Citations the text already links inline are not repeated as chips.
  const inline = new Set(
    parts.flatMap((p) =>
      p.kind === 'citation' ? [p.messageId] : p.kind === 'source' ? [p.sourceId] : [],
    ),
  );
  const extra = message.citations.filter((id) => !inline.has(id));
  const extraMessages = extra.filter((id) => !SOURCE_ID_PATTERN.test(id));
  const extraSources = extra.filter((id) => SOURCE_ID_PATTERN.test(id));
  return (
    <li
      data-testid="head-message"
      data-role="head"
      data-kind={message.kind}
      className="mr-auto max-w-[94%] rounded-2xl rounded-bl-md border border-head/30 bg-head/6 px-3 py-2"
    >
      {message.kind === 'summary' && (
        <p className="mb-1 text-[10px] tracking-wide text-head uppercase">Summary</p>
      )}
      <p className="text-sm leading-relaxed whitespace-pre-wrap text-ink">
        <span className="sr-only">{name}: </span>
        {parts.map((part, i) =>
          part.kind === 'source' ? (
            <span key={i} className="mx-0.5 inline-block align-baseline">
              <SourceChip id={part.sourceId} sources={sources} />
            </span>
          ) : part.kind === 'text' || !known(part.messageId) ? (
            <span key={i}>{part.kind === 'text' ? part.text : `[${part.messageId}]`}</span>
          ) : (
            <CitationButton
              key={i}
              messageId={part.messageId}
              label={citationLabel(index, view, part.messageId)}
              onShowMessage={onShowMessage}
            />
          ),
        )}
      </p>
      {extraMessages.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1" aria-label="Cited messages">
          {extraMessages.map((messageId) => (
            <li key={messageId}>
              <CitationButton
                messageId={messageId}
                label={citationLabel(index, view, messageId)}
                onShowMessage={onShowMessage}
                chip
              />
            </li>
          ))}
        </ul>
      )}
      {extraSources.length > 0 && (
        <div className="mt-2">
          <SourceChips ids={extraSources} sources={sources} />
        </div>
      )}
    </li>
  );
}

function CitationButton({
  messageId,
  label,
  onShowMessage,
  chip = false,
}: {
  messageId: MessageId;
  label: string;
  onShowMessage: (messageId: MessageId) => void;
  chip?: boolean;
}) {
  return (
    <button
      type="button"
      data-testid="head-citation"
      data-message-id={messageId}
      onClick={() => onShowMessage(messageId)}
      title={`Show ${label} in the transcript`}
      className={
        chip
          ? 'max-w-[14rem] truncate rounded-md border border-line px-1.5 py-px text-[11px] text-muted hover:border-head/50 hover:text-ink'
          : 'mx-0.5 rounded px-1 align-baseline text-[11px] text-head underline decoration-head/40 underline-offset-2 hover:text-ink'
      }
    >
      {label}
    </button>
  );
}

/** "Security & Risk · msg-12": who said the cited message. */
function citationLabel(index: CouncilIndex, view: SessionView, messageId: MessageId): string {
  const at = view.messageIndex[messageId];
  const entry = at === undefined ? undefined : view.transcript[at];
  if (entry?.kind === 'agent') return `${index.agent(entry.agentId)?.name ?? entry.agentId}`;
  if (entry?.kind === 'user') return 'You';
  if (entry?.kind === 'head_directive') return headNameOf(view.council);
  return messageId;
}
