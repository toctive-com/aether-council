import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ServerStatus } from './ServerStatus';

const healthy = {
  status: 'ok' as const,
  service: 'AetherCouncil',
  uptimeSeconds: 1,
  database: 'ok' as const,
};

describe('ServerStatus', () => {
  it('shows online when the server and database are healthy', async () => {
    render(<ServerStatus check={() => Promise.resolve(healthy)} />);
    expect(screen.getByRole('status').dataset.state).toBe('checking');
    await waitFor(() => expect(screen.getByRole('status').dataset.state).toBe('online'));
    expect(screen.getByRole('status').textContent).toContain('Server online');
  });

  it('shows offline when the database is down', async () => {
    render(
      <ServerStatus
        check={() => Promise.resolve({ ...healthy, status: 'degraded', database: 'unreachable' })}
      />,
    );
    await waitFor(() => expect(screen.getByRole('status').dataset.state).toBe('offline'));
    expect(screen.getByRole('status').title).toBe('The database is unreachable');
  });

  it('shows offline with the failure reason when the check fails', async () => {
    render(<ServerStatus check={() => Promise.reject(new Error('HTTP 503'))} />);
    await waitFor(() => expect(screen.getByRole('status').dataset.state).toBe('offline'));
    expect(screen.getByRole('status').title).toBe('HTTP 503');
  });
});
