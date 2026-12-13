import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState } from 'react';
import { afterAccountChange } from '../../auth/account-change';
import { useCurrentUser } from '../../auth/auth';
import { authApi } from '../../net/api';

/** "Sign in" for guests; for a signed-in user, a menu with Settings and Sign out. */
export function AccountMenu() {
  const user = useCurrentUser();
  const router = useRouter();
  const href = useRouterState({ select: (s) => s.location.href });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
    };
  }, [open]);

  if (!user) {
    const onAuthPage = href.startsWith('/login') || href.startsWith('/signup');
    return (
      <Link
        to="/login"
        search={onAuthPage ? {} : { redirect: href }}
        className="rounded-md border border-line px-2.5 py-1 text-sm text-ink hover:border-line-strong"
        data-testid="sign-in-link"
      >
        Sign in
      </Link>
    );
  }

  const signOut = async () => {
    setBusy(true);
    try {
      await authApi.logout();
    } finally {
      // Even if the server is unreachable, the page forgets the account.
      setOpen(false);
      setBusy(false);
      await afterAccountChange(router, '/councils');
    }
  };

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
        data-testid="account-button"
        className="flex max-w-44 items-center gap-2 rounded-md border border-line px-2 py-1 text-sm text-ink hover:border-line-strong"
      >
        <span
          aria-hidden
          className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent"
        >
          {user.displayName.slice(0, 1).toUpperCase()}
        </span>
        <span className="truncate">{user.displayName}</span>
      </button>
      {open && (
        <div
          id={menuId}
          className="absolute top-full right-0 z-30 mt-1 flex w-56 flex-col rounded-xl border border-line bg-panel-solid p-1.5 text-sm shadow-lg"
        >
          <p className="truncate px-2.5 py-1.5 text-xs text-faint" title={user.email}>
            {user.email}
          </p>
          <Link
            to="/settings"
            onClick={() => setOpen(false)}
            className="rounded-md px-2.5 py-1.5 text-ink hover:bg-panel-raised"
          >
            Settings
          </Link>
          <button
            type="button"
            disabled={busy}
            onClick={() => void signOut()}
            className="rounded-md px-2.5 py-1.5 text-left text-ink hover:bg-panel-raised disabled:opacity-50"
          >
            {busy ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      )}
    </div>
  );
}
