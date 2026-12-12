import { CouncilIdSchema, SessionIdSchema, type AssistantPageContext } from '@aether/shared';
import { useRouterState } from '@tanstack/react-router';
import { useMemo } from 'react';

export const ASSISTANT_PATH = '/assistant';

export const isAssistantPath = (pathname: string) =>
  pathname.replace(/\/+$/, '') === ASSISTANT_PATH;

function segment(value: string | undefined): string | undefined {
  if (value === undefined || value === '') return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

/**
 * Where the user is, as the assistant needs it: the path, plus the council or session the
 * page shows, so "add a member to this council" resolves. Ids that cannot exist are dropped
 * rather than sent (the server would reject the whole message).
 */
export function pageContextFor(pathname: string): AssistantPageContext {
  const route = pathname.trim() === '' ? '/' : pathname.slice(0, 512);
  const [first, second] = pathname.split('/').filter(Boolean);
  const id = segment(second);
  if (first === 'councils' && id !== undefined && id !== 'new') {
    const councilId = CouncilIdSchema.safeParse(id);
    if (councilId.success) return { route, councilId: councilId.data };
  }
  if (first === 'sessions' && id !== undefined) {
    const sessionId = SessionIdSchema.safeParse(id);
    if (sessionId.success) return { route, sessionId: sessionId.data };
  }
  return { route };
}

/** The current page's context, kept in step with the router. */
export function usePageContext(): AssistantPageContext {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return useMemo(() => pageContextFor(pathname), [pathname]);
}

/** True on the full assistant page, where the side panel is not offered. */
export function useOnAssistantPage(): boolean {
  return useRouterState({ select: (s) => isAssistantPath(s.location.pathname) });
}
