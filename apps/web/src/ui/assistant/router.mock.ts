import { createElement, type MouseEvent, type ReactNode } from 'react';
import { vi } from 'vitest';

/**
 * A stand-in for `@tanstack/react-router` in component tests:
 * `vi.mock('@tanstack/react-router', async () => (await import('./router.mock')).routerMock)`.
 * Links render as plain anchors with their params filled in and never navigate.
 */

export const routerLocation = { pathname: '/', href: '/' };
export const invalidate = vi.fn(() => Promise.resolve());
export const navigate = vi.fn(() => Promise.resolve());

export function setLocation(pathname: string): void {
  routerLocation.pathname = pathname;
  routerLocation.href = pathname;
}

interface LinkProps {
  to: string;
  params?: Record<string, string>;
  search?: unknown;
  children?: ReactNode;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  [attribute: string]: unknown;
}

function Link({ to, params, search: _search, children, onClick, ...rest }: LinkProps) {
  const href = to.replace(/\$(\w+)/g, (_, key: string) => encodeURIComponent(params?.[key] ?? ''));
  return createElement(
    'a',
    {
      ...rest,
      href,
      onClick: (event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        event.preventDefault();
      },
    },
    children,
  );
}

export const routerMock = {
  Link,
  useRouter: () => ({ invalidate, navigate }),
  useNavigate: () => navigate,
  useRouterState: <T>({ select }: { select: (state: { location: typeof routerLocation }) => T }) =>
    select({ location: routerLocation }),
};
