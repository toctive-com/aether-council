import { ApiRequestError } from '../../net/api';
import type { SaveOutcome } from './CouncilEditor';

/** Runs a council API call and turns its failure into editor feedback. */
export async function toOutcome(
  run: () => Promise<unknown>,
  fallback: string,
): Promise<SaveOutcome> {
  try {
    await run();
    return { ok: true };
  } catch (err) {
    if (err instanceof ApiRequestError)
      return { ok: false, message: err.message, issues: err.issues };
    return { ok: false, message: fallback };
  }
}
