import type { AssistantMessage, AssistantProposal, AssistantToolTrace } from '@aether/shared';
import { useRouter } from '@tanstack/react-router';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AssistantComposer } from './AssistantComposer';
import { AssistantText } from './AssistantText';
import { useAssistantStore, type AssistantError, type PendingMessage } from './assistant-store';
import { usePageContext } from './page-context';
import { ProposalCard } from './ProposalCard';
import { suggestionsFor } from './suggestions';

export interface ConversationViewProps {
  /** Called when a link in the conversation is followed (the panel closes on phones). */
  onNavigate?: (() => void) | undefined;
  /** The full page's preview: which proposal it shows, and how to pick another. */
  previewProposalId?: string | null | undefined;
  onPreview?: ((proposalId: string) => void) | undefined;
}

/** Longest reply read out by the live region; the log holds the full text. */
const ANNOUNCE_CHARS = 280;

/**
 * The active conversation: messages with their tool traces and proposal cards, the working
 * indicator, errors, and the composer. Shared by the side panel and the full page.
 */
export function ConversationView({
  onNavigate,
  previewProposalId,
  onPreview,
}: ConversationViewProps) {
  const router = useRouter();
  const context = usePageContext();
  const conversation = useAssistantStore((s) => s.conversation);
  const conversationId = useAssistantStore((s) => s.conversationId);
  const status = useAssistantStore((s) => s.status);
  const loading = useAssistantStore((s) => s.loading);
  const sending = useAssistantStore((s) => s.sending);
  const pending = useAssistantStore((s) => s.pending);
  const decidingId = useAssistantStore((s) => s.decidingId);
  const error = useAssistantStore((s) => s.error);
  const draft = useAssistantStore((s) => s.draft);
  const setDraft = useAssistantStore((s) => s.setDraft);
  const send = useAssistantStore((s) => s.send);
  const confirm = useAssistantStore((s) => s.confirm);
  const reject = useAssistantStore((s) => s.reject);
  const retry = useAssistantStore((s) => s.retry);
  const dismissError = useAssistantStore((s) => s.dismissError);

  const messages = useMemo(() => conversation?.messages ?? [], [conversation]);
  const proposals = useMemo(
    () => new Map((conversation?.proposals ?? []).map((p) => [p.id, p])),
    [conversation],
  );

  const onConfirm = (proposalId: string) => {
    void confirm(proposalId).then((proposal) => {
      // Councils and sessions changed: refresh whatever the page behind shows.
      if (proposal?.status === 'applied') void router.invalidate();
    });
  };
  const onReject = (proposalId: string) => void reject(proposalId);
  const onSend = (text: string) => send(text, context);

  const empty = messages.length === 0 && pending === null;
  const showLoading = loading && conversation === null && conversationId !== null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <MessageLog
        // A fresh log per conversation: history already there when it loads is not announced.
        key={conversation?.id ?? 'new'}
        messages={messages}
        proposals={proposals}
        pending={pending}
        sending={sending}
        decidingId={decidingId}
        onConfirm={onConfirm}
        onReject={onReject}
        onNavigate={onNavigate}
        previewProposalId={previewProposalId ?? null}
        onPreview={onPreview}
      >
        {showLoading ? (
          <p className="m-auto text-sm text-muted">Loading the conversation…</p>
        ) : (
          empty && (
            <EmptyState
              suggestions={suggestionsFor(status?.brain ?? null, context)}
              disabled={sending}
              onPick={(text) => void onSend(text)}
            />
          )
        )}
      </MessageLog>
      <div className="flex flex-col gap-2 border-t border-line p-3">
        {error && (
          <ErrorBanner error={error} onRetry={() => void retry()} onDismiss={dismissError} />
        )}
        <AssistantComposer
          draft={draft}
          onDraftChange={setDraft}
          sending={sending}
          onSend={onSend}
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ log */

interface MessageLogProps {
  messages: readonly AssistantMessage[];
  proposals: ReadonlyMap<string, AssistantProposal>;
  pending: PendingMessage | null;
  sending: boolean;
  decidingId: string | null;
  onConfirm: (proposalId: string) => void;
  onReject: (proposalId: string) => void;
  onNavigate: (() => void) | undefined;
  previewProposalId: string | null;
  onPreview: ((proposalId: string) => void) | undefined;
  children: ReactNode;
}

function MessageLog({
  messages,
  proposals,
  pending,
  sending,
  decidingId,
  onConfirm,
  onReject,
  onNavigate,
  previewProposalId,
  onPreview,
  children,
}: MessageLogProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const last = messages.at(-1);

  // Follow the conversation: new messages, the pending one, the working indicator.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, last?.seq, pending, sending]);

  // A card belongs under the message that proposed it; later notes about it carry its id too.
  const cardSeqs = useMemo(() => {
    const seen = new Set<string>();
    const seqs = new Set<number>();
    for (const message of messages) {
      if (message.role !== 'assistant' || message.proposalId === null) continue;
      if (seen.has(message.proposalId)) continue;
      seen.add(message.proposalId);
      seqs.add(message.seq);
    }
    return seqs;
  }, [messages]);

  // Replies that arrive while the log is shown are read out; history is not.
  const lastReply = messages.findLast((m) => m.role === 'assistant');
  const [initialReplySeq] = useState(lastReply?.seq ?? 0);
  const announcement =
    lastReply && lastReply.seq > initialReplySeq
      ? `Assistant: ${lastReply.text.length > ANNOUNCE_CHARS ? `${lastReply.text.slice(0, ANNOUNCE_CHARS)}…` : lastReply.text}`
      : null;

  return (
    <>
      <div
        ref={listRef}
        role="log"
        // New replies are announced through the dedicated region below, once each.
        aria-live="off"
        aria-label="Assistant conversation"
        tabIndex={0}
        data-testid="assistant-log"
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-3 [scrollbar-color:var(--color-line-strong)_transparent] [scrollbar-width:thin]"
      >
        {messages.map((message) => {
          const proposal =
            message.proposalId !== null && cardSeqs.has(message.seq)
              ? proposals.get(message.proposalId)
              : undefined;
          return (
            <MessageItem key={message.seq} message={message}>
              {proposal && (
                <ProposalCard
                  proposal={proposal}
                  deciding={decidingId === proposal.id}
                  busy={decidingId !== null}
                  onConfirm={onConfirm}
                  onReject={onReject}
                  onNavigate={onNavigate}
                  onPreview={onPreview}
                  previewed={previewProposalId === proposal.id}
                />
              )}
            </MessageItem>
          );
        })}
        {pending && <PendingItem pending={pending} />}
        {sending && (
          <p className="flex items-center gap-2 text-xs text-muted" data-testid="assistant-working">
            <span aria-hidden className="flex gap-1">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="size-1.5 animate-pulse-soft rounded-full bg-accent"
                  style={{ animationDelay: `${i * 0.2}s` }}
                />
              ))}
            </span>
            Working…
          </p>
        )}
        {children}
      </div>
      <div
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="assistant-announcer"
      >
        {announcement && <p key={lastReply?.seq}>{announcement}</p>}
      </div>
    </>
  );
}

function MessageItem({ message, children }: { message: AssistantMessage; children: ReactNode }) {
  if (message.role === 'user') {
    return (
      <div className="flex flex-col items-end" data-testid="assistant-message" data-role="user">
        <p className="sr-only">You said:</p>
        <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-accent-soft px-3 py-2 text-sm break-words whitespace-pre-wrap text-ink">
          {message.text}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2" data-testid="assistant-message" data-role="assistant">
      <p className="sr-only">Assistant:</p>
      {message.trace.length > 0 && <TraceChips trace={message.trace} />}
      <div className="max-w-[95%] rounded-2xl rounded-bl-sm bg-panel-raised px-3 py-2 text-sm text-ink">
        <AssistantText text={message.text} />
      </div>
      {children}
    </div>
  );
}

function TraceChips({ trace }: { trace: readonly AssistantToolTrace[] }) {
  return (
    <ul aria-label="What the assistant looked up" className="flex flex-wrap gap-1.5">
      {trace.map((step, i) => (
        <li
          key={i}
          data-testid="assistant-trace"
          data-ok={step.ok}
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
            step.ok ? 'border-line text-muted' : 'border-danger/40 text-danger'
          }`}
        >
          <span aria-hidden>{step.ok ? '✓' : '✕'}</span>
          {step.summary}
          {!step.ok && <span className="sr-only"> (failed)</span>}
        </li>
      ))}
    </ul>
  );
}

function PendingItem({ pending }: { pending: PendingMessage }) {
  return (
    <div
      className="flex flex-col items-end gap-1"
      data-testid="assistant-message"
      data-role="user"
      data-pending={pending.failed ? 'failed' : 'sending'}
    >
      <p className="sr-only">You said:</p>
      <p
        className={`max-w-[85%] rounded-2xl rounded-br-sm px-3 py-2 text-sm break-words whitespace-pre-wrap text-ink ${
          pending.failed ? 'border border-danger/50 bg-danger/10' : 'bg-accent-soft opacity-80'
        }`}
      >
        {pending.text}
      </p>
      {pending.failed && <p className="text-[11px] text-danger">Not sent</p>}
    </div>
  );
}

/* ----------------------------------------------------------------- empty/error */

function EmptyState({
  suggestions,
  disabled,
  onPick,
}: {
  suggestions: readonly string[];
  disabled: boolean;
  onPick: (text: string) => void;
}) {
  return (
    <div className="my-auto flex flex-col gap-3 px-1 py-4" data-testid="assistant-empty">
      <div>
        <h3 className="font-display text-base font-semibold text-ink">How can I help?</h3>
        <p className="text-sm text-muted">
          I can design, create, edit and delete councils, start and find sessions, and explain how
          the platform works. Nothing changes until you confirm it.
        </p>
      </div>
      <ul aria-label="Suggestions" className="flex flex-col gap-1.5">
        {suggestions.map((text) => (
          <li key={text}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick(text)}
              className="w-full rounded-lg border border-line px-3 py-2 text-left text-sm text-ink hover:border-line-strong hover:bg-panel-raised disabled:opacity-60"
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const RETRY_LABEL: Record<AssistantError['action'], string> = {
  load: 'Retry',
  send: 'Resend',
  confirm: 'Try again',
  reject: 'Try again',
  list: 'Retry',
  delete: 'Try again',
};

export function ErrorBanner({
  error,
  onRetry,
  onDismiss,
}: {
  error: AssistantError;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="alert"
      data-testid="assistant-error"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-ink"
    >
      <span className="min-w-0 flex-1">{error.message}</span>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-md border border-line px-2 py-1 text-ink hover:border-line-strong"
      >
        {RETRY_LABEL[error.action]}
      </button>
      <button
        type="button"
        onClick={onDismiss}
        className="rounded-md px-2 py-1 text-muted hover:text-ink"
      >
        Dismiss
      </button>
    </div>
  );
}
