import { LlmError } from './types.js';

/**
 * Safe, compact descriptions of model-call failures for logs and user-facing hints. Provider
 * SDK errors (OpenAI, Anthropic, Gemini) carry an HTTP `status` and a message; neither ever
 * includes the prompt, but a message may echo part of a credential, so key-like tokens are
 * redacted before anything is logged.
 */

export interface LlmFailureSummary {
  /** Error class name, e.g. `NotFoundError`, `LlmError`, `TimeoutError`. */
  readonly name: string;
  /** HTTP status when the provider answered with one. */
  readonly status: number | null;
  /** {@link LlmError} code, when it is one. */
  readonly code: string | null;
  /** Redacted, single-line, clipped message. */
  readonly message: string;
}

const MAX_MESSAGE = 300;

/** `sk-…`, `sk-or-v1-…`, `AIza…` style keys and bearer tokens. */
const SECRET_PATTERNS = [
  /\b(sk|pk|rk)-[A-Za-z0-9_-]{8,}/g,
  /\bAIza[A-Za-z0-9_-]{20,}/g,
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((t, pattern) => t.replace(pattern, '[redacted]'), text);
}

export function summarizeLlmFailure(error: unknown): LlmFailureSummary {
  const raw = error instanceof Error ? error.message : String(error);
  const oneLine = redactSecrets(raw.replace(/\s+/g, ' ').trim());
  const status =
    typeof error === 'object' && error !== null && 'status' in error ? error.status : undefined;
  return {
    name: error instanceof Error ? error.name : typeof error,
    status: typeof status === 'number' ? status : null,
    code: error instanceof LlmError ? error.code : null,
    message: oneLine.length > MAX_MESSAGE ? `${oneLine.slice(0, MAX_MESSAGE - 1)}…` : oneLine,
  };
}

/** One log line: `<what> failed (provider/model): Name [status 404] [CODE]: message`. */
export function describeLlmFailure(
  what: string,
  source: { provider: string; model: string },
  error: unknown,
): string {
  const s = summarizeLlmFailure(error);
  const status = s.status === null ? '' : ` status ${s.status}`;
  const code = s.code === null ? '' : ` ${s.code}`;
  return `${what} failed (${source.provider}/${source.model}): ${s.name}${status}${code}: ${s.message}`;
}

/**
 * OpenRouter's answer when `provider.require_parameters` leaves no endpoint for the model:
 * the request uses a parameter (temperature, structured outputs) the model does not accept.
 */
export function isUnsupportedParametersError(error: unknown): boolean {
  const { status, message } = summarizeLlmFailure(error);
  return status === 404 && /no endpoints found/i.test(message);
}

export const UNSUPPORTED_PARAMETERS_HINT =
  'The model may not support a parameter this app sends: a sampling temperature (leave LLM_TEMPERATURE unset) or structured JSON-schema outputs. Try another model if it persists.';
