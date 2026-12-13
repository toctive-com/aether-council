import { Link, useRouterState } from '@tanstack/react-router';
import { AssistantIcon } from './AssistantIcon';

/** What guests see in place of a conversation: chats belong to an account. */
export function AssistantSignIn({ onNavigate }: { onNavigate?: () => void }) {
  const href = useRouterState({ select: (s) => s.location.href });
  return (
    <div
      className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
      data-testid="assistant-sign-in"
    >
      <AssistantIcon className="size-8 text-accent" />
      <p className="max-w-xs text-sm text-muted">
        The assistant builds and edits councils for you, and starts sessions. Your conversations are
        saved to your account, so sign in to use it.
      </p>
      <Link
        to="/login"
        search={{ redirect: href }}
        onClick={onNavigate}
        className="rounded-lg bg-accent-strong px-4 py-2 text-sm font-semibold text-hall hover:bg-accent"
      >
        Sign in
      </Link>
    </div>
  );
}
