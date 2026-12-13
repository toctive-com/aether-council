import { Link, createFileRoute, redirect, useRouter } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { z } from 'zod';
import { afterAccountChange } from '../auth/account-change';
import { safeRedirect, useAuth } from '../auth/auth';
import { authApi } from '../net/api';
import { AuthShell } from '../ui/account/AuthShell';
import { FormField } from '../ui/account/forms';
import { PRIMARY_BUTTON, formErrors } from '../ui/account/form-utils';

const SearchSchema = z.object({ redirect: z.string().optional().catch(undefined) });

export const Route = createFileRoute('/signup')({
  validateSearch: SearchSchema,
  beforeLoad: ({ context, search }) => {
    if (context.auth.user) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw redirect({ href: safeRedirect(search.redirect) });
    }
  },
  head: () => ({ meta: [{ title: 'Create an account · AetherCouncil' }] }),
  component: SignupPage,
});

function SignupPage() {
  const { redirect: target } = Route.useSearch();
  const { signupEnabled } = useAuth();
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReturnType<typeof formErrors> | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await authApi.signup({ displayName, email, password });
      await afterAccountChange(router, safeRedirect(target));
    } catch (e) {
      setError(formErrors(e, 'Could not create the account.'));
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Create an account">
      {signupEnabled ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)} noValidate>
          <FormField
            label="Name"
            name="displayName"
            autoComplete="name"
            required
            maxLength={60}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            error={error?.fields.displayName}
          />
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
            autoComplete="new-password"
            required
            minLength={10}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={error?.fields.password}
            hint="At least 10 characters."
          />
          {error && (
            <p role="alert" className="text-sm text-danger" data-testid="auth-error">
              {error.message}
            </p>
          )}
          <button type="submit" disabled={busy} className={PRIMARY_BUTTON}>
            {busy ? 'Creating…' : 'Create account'}
          </button>
        </form>
      ) : (
        <p role="status" className="text-sm text-muted">
          New accounts are not being accepted on this server. Ask its operator for an account.
        </p>
      )}
      <p className="text-sm text-muted">
        Already have an account?{' '}
        <Link to="/login" search={{ redirect: target }} className="text-accent hover:underline">
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}
