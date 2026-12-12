import type { ProviderKind } from '@aether/shared';
import type { ConnectionState } from '../../state/session-store';

const PROVIDER_LABEL: Record<ProviderKind, string> = {
  mock: 'Demo',
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
};

/** "Demo" for the deterministic engine, otherwise the live provider and its council model. */
export function ProviderBadge({ kind, model }: { kind: ProviderKind; model?: string | undefined }) {
  const live = kind !== 'mock';
  return (
    <span
      data-testid="provider-badge"
      title={
        live
          ? `Live LLM: ${PROVIDER_LABEL[kind]}${model ? ` · ${model}` : ''}`
          : 'Deterministic demo engine: no API calls'
      }
      className={`inline-flex max-w-48 items-center gap-1.5 truncate rounded-full border px-2.5 py-1 text-xs ${
        live ? 'border-accent-strong/60 text-accent' : 'border-line text-muted'
      }`}
    >
      <span aria-hidden className={`size-1.5 rounded-full ${live ? 'bg-accent' : 'bg-faint'}`} />
      {live ? `LLM · ${PROVIDER_LABEL[kind]}` : 'Demo mode'}
    </span>
  );
}

const CONNECTION: Record<ConnectionState, { label: string; dot: string }> = {
  idle: { label: 'Not connected', dot: 'bg-faint' },
  connecting: { label: 'Connecting', dot: 'bg-status-flagged animate-pulse-soft' },
  live: { label: 'Live', dot: 'bg-success animate-pulse-soft' },
  reconnecting: { label: 'Reconnecting', dot: 'bg-status-flagged animate-pulse-soft' },
  ended: { label: 'Ended', dot: 'bg-faint' },
  error: { label: 'Disconnected', dot: 'bg-danger' },
};

export function ConnectionBadge({
  state,
  error,
}: {
  state: ConnectionState;
  error: string | null;
}) {
  const { label, dot } = CONNECTION[state];
  return (
    <span
      role="status"
      data-testid="connection"
      data-state={state}
      title={error ?? undefined}
      className="inline-flex items-center gap-1.5 text-xs text-muted"
    >
      <span aria-hidden className={`size-2 rounded-full ${dot}`} />
      {label}
    </span>
  );
}
