import { Link, createFileRoute, redirect, useRouter } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { z } from 'zod';
import { afterAccountChange } from '../auth/account-change';
import { safeRedirect, useAuth } from '../auth/auth';
import { authApi } from '../net/api';
import { FormField } from '../ui/account/forms';
import { PRIMARY_BUTTON, formErrors } from '../ui/account/form-utils';
import { AuthShell } from '../ui/account/AuthShell';

const SearchSchema = z.object({ redirect: z.string().optional().catch(undefined) });

export const Route = createFileRoute('/login')({
  validateSearch: SearchSchema,
  beforeLoad: ({ context, search }) => {
    if (context.auth.user) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw redirect({ href: safeRedirect(search.redirect) });
    }
  },
  head: () => ({ meta: [{ title: 'Sign in · AetherCouncil' }] }),
  component: LoginPage,
});

function LoginPage() {
  const { redirect: target } = Route.useSearch();
  const { signupEnabled } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReturnType<typeof formErrors> | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await authApi.login({ email, password });
      await afterAccountChange(router, safeRedirect(target));
    } catch (e) {
      setError(formErrors(e, 'Could not sign in.'));
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Sign in">
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)} noValidate>
        <FormField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={error?.fields.email}
        />
        <FormField
          label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={error?.fields.password}
        />
        {error && (
          <p role="alert" className="text-sm text-danger" data-testid="auth-error">
            {error.message}
          </p>
        )}
        <button type="submit" disabled={busy} className={PRIMARY_BUTTON}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="text-sm text-muted">
        {signupEnabled ? (
          <>
            New here?{' '}
            <Link
              to="/signup"
              search={{ redirect: target }}
              className="text-accent hover:underline"
            >
              Create an account
            </Link>
          </>
        ) : (
          'New accounts are not being accepted on this server.'
        )}
      </p>
    </AuthShell>
  );
}
