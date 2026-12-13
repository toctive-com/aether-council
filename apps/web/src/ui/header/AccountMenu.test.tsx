import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as api from '../../net/api';
import { authApi } from '../../net/api';
import { useAssistantStore } from '../assistant/assistant-store';
import { invalidate, navigate, routerAuth, setLocation } from '../assistant/router.mock';
import { AccountMenu } from './AccountMenu';

vi.mock(
  '@tanstack/react-router',
  async () => (await import('../assistant/router.mock')).routerMock,
);
vi.mock('../../net/api', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  authApi: { logout: vi.fn(() => Promise.resolve()) },
}));

const ADA = {
  id: 'u1',
  email: 'ada@example.com',
  displayName: 'Ada',
  createdAt: '2026-12-01T00:00:00.000Z',
};

beforeEach(() => {
  routerAuth.user = ADA;
  invalidate.mockClear();
  navigate.mockClear();
  setLocation('/councils');
});

describe('AccountMenu', () => {
  it('offers guests a sign-in link that comes back to this page', () => {
    routerAuth.user = null;
    render(<AccountMenu />);
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login');
  });

  it('opens a menu with the email, Settings and Sign out; Escape closes it', async () => {
    const user = userEvent.setup();
    render(<AccountMenu />);
    const button = screen.getByRole('button', { name: 'Ada' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await user.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('ada@example.com')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/settings');
    await user.keyboard('{Escape}');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('signs out, forgets the assistant state and reloads the routes', async () => {
    const user = userEvent.setup();
    useAssistantStore.setState({ conversationId: 'c1', draft: 'secret plans' });
    render(<AccountMenu />);
    await user.click(screen.getByRole('button', { name: 'Ada' }));
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(authApi.logout).toHaveBeenCalledTimes(1);
    expect(useAssistantStore.getState()).toMatchObject({ conversationId: null, draft: '' });
    expect(invalidate).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith({ href: '/councils', replace: true });
  });
});
