import { useEffect, useState } from 'react';
import { fetchHealth } from '../../net/api';

type Status = { kind: 'checking' } | { kind: 'online' } | { kind: 'offline'; reason: string };

const LABEL: Record<Status['kind'], string> = {
  checking: 'Connecting…',
  online: 'Server online',
  offline: 'Server offline',
};

const DOT: Record<Status['kind'], string> = {
  checking: 'bg-status-flagged',
  online: 'bg-success',
  offline: 'bg-danger',
};

/** Checks the backend (and its database) once on mount and shows the result as a status chip. */
export function ServerStatus({ check = fetchHealth }: { check?: typeof fetchHealth }) {
  const [status, setStatus] = useState<Status>({ kind: 'checking' });

  useEffect(() => {
    const ctrl = new AbortController();
    check(ctrl.signal)
      .then((health) =>
        setStatus(
          health.database === 'ok'
            ? { kind: 'online' }
            : { kind: 'offline', reason: 'The database is unreachable' },
        ),
      )
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setStatus({ kind: 'offline', reason: err instanceof Error ? err.message : String(err) });
      });
    return () => ctrl.abort();
  }, [check]);

  return (
    <span
      role="status"
      data-testid="server-status"
      data-state={status.kind}
      title={status.kind === 'offline' ? status.reason : undefined}
      className="inline-flex items-center gap-2 rounded-full border border-line px-2.5 py-1 text-xs text-muted"
    >
      <span aria-hidden className={`size-2 rounded-full ${DOT[status.kind]}`} />
      {LABEL[status.kind]}
    </span>
  );
}
