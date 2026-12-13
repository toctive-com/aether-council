import type { ReactNode } from 'react';
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
  useRouter,
  type ErrorComponentProps,
} from '@tanstack/react-router';
import { loadAuth } from '../auth/auth';
import { AssistantHost } from '../ui/assistant/AssistantHost';
import { ErrorPanel } from '../ui/ErrorPanel';
import appCss from '../styles/app.css?url';

export const Route = createRootRoute({
  // Every page knows who is signed in (`useAuth()`, `context.auth` in child routes).
  beforeLoad: async () => ({ auth: await loadAuth() }),
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      {
        name: 'description',
        content:
          'A council of strictly scoped AI agents that deliberates on your problems, debates and goals.',
      },
      { name: 'theme-color', content: '#07090f' },
      { title: 'AetherCouncil' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  component: RootComponent,
  errorComponent: RootError,
  notFoundComponent: () => <ErrorPanel notFound error={null} />,
});

function RootComponent() {
  return (
    <RootDocument>
      <Outlet />
      <AssistantHost />
    </RootDocument>
  );
}

function RootError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <ErrorPanel
      error={error}
      onRetry={() => {
        reset();
        void router.invalidate();
      }}
    />
  );
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="font-sans antialiased">
        <div className="flex min-h-dvh flex-col">{children}</div>
        <Scripts />
      </body>
    </html>
  );
}
