import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ServerStatus } from './ServerStatus';

describe('ServerStatus', () => {
  it('shows online when the health check succeeds', async () => {
    render(
      <ServerStatus
        check={() => Promise.resolve({ status: 'ok', service: 'x', uptimeSeconds: 1 })}
      />,
    );
    expect(screen.getByRole('status').dataset.state).toBe('checking');
    await waitFor(() => expect(screen.getByRole('status').dataset.state).toBe('online'));
    expect(screen.getByRole('status').textContent).toContain('Council server online');
  });

  it('shows offline with the failure reason when the check fails', async () => {
    render(<ServerStatus check={() => Promise.reject(new Error('HTTP 503'))} />);
    await waitFor(() => expect(screen.getByRole('status').dataset.state).toBe('offline'));
    expect(screen.getByRole('status').title).toBe('HTTP 503');
  });
});
