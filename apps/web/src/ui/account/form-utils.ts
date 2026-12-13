import { ApiRequestError } from '../../net/api';

/** Field messages by name from a 422, and one message for everything else. */
export function formErrors(
  error: unknown,
  fallback: string,
): { message: string; fields: Record<string, string> } {
  if (!(error instanceof ApiRequestError))
    return { message: `${fallback} Is the server running?`, fields: {} };
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[issue.path] ??= issue.message;
  return {
    message: error.issues.length > 0 ? 'Check the highlighted fields.' : error.message,
    fields,
  };
}

export const PRIMARY_BUTTON =
  'rounded-lg bg-accent-strong px-4 py-2 text-sm font-semibold text-hall hover:bg-accent disabled:opacity-50';
export const GHOST_BUTTON =
  'rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:border-line-strong disabled:opacity-50';
