import type { useRouter } from '@tanstack/react-router';
import { useAssistantStore } from '../ui/assistant/assistant-store';
import { forgetAuth } from './auth';

/**
 * After signing in or out: drop everything the previous account (or guest) saw, reload
 * every route with the new identity, then go to `to`.
 */
export async function afterAccountChange(
  router: ReturnType<typeof useRouter>,
  to: string,
): Promise<void> {
  forgetAuth();
  useAssistantStore.getState().reset();
  await router.invalidate();
  await router.navigate({ href: to, replace: true });
}
