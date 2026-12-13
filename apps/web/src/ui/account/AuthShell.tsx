import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { AppHeader } from '../header/AppHeader';

/** The narrow card the sign-in and sign-up pages share. */
export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <AppHeader />
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 p-3 py-10">
        <div className="panel flex flex-col gap-4 p-6">
          <div>
            <h1 className="font-display text-2xl font-semibold text-ink">{title}</h1>
            <p className="mt-1 text-sm text-muted">
              Your councils, sessions and assistant chats are private to your account. Built-in
              councils stay open to everyone.
            </p>
          </div>
          {children}
        </div>
        <Link to="/councils" className="text-center text-xs text-muted hover:text-ink">
          Continue as a guest (demo councils only)
        </Link>
      </main>
    </>
  );
}
