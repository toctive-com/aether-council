import { Link } from '@tanstack/react-router';
import { ApiRequestError } from '../net/api';

/** Explains a failed page load in plain words, with a way forward. */
export function ErrorPanel({
  error,
  onRetry,
  notFound: forceNotFound = false,
}: {
  error: unknown;
  onRetry?: () => void;
  notFound?: boolean;
}) {
  const notFound = forceNotFound || (error instanceof ApiRequestError && error.status === 404);
  const title = notFound ? 'Not found' : 'Something went wrong';
  const message = forceNotFound
    ? 'There is nothing at this address.'
    : error instanceof ApiRequestError
      ? error.message
      : 'The page could not be loaded. Check that the council server is running, then try again.';
  return (
    <div role="alert" className="panel mx-auto mt-16 flex max-w-lg flex-col gap-3 p-6">
      <h1 className="font-display text-xl font-semibold text-ink">{title}</h1>
      <p className="text-sm text-muted">{message}</p>
      <div className="flex gap-2">
        {onRetry && !notFound && (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg bg-accent-strong px-3 py-1.5 text-sm font-semibold text-hall hover:bg-accent"
          >
            Try again
          </button>
        )}
        <Link
          to="/"
          className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:border-line-strong"
        >
          Back to the hall
        </Link>
      </div>
    </div>
  );
}
