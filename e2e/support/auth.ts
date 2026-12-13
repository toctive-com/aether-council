import { expect, type Page } from '@playwright/test';
import { API } from './assistant.js';
import { uniqueId } from './unique-id.js';

export const PASSWORD = 'correct-horse-battery';

export interface TestAccount {
  email: string;
  displayName: string;
}

/**
 * Creates a fresh account and signs this page's browser context in (the session cookie lands
 * in the context's cookie jar, which `page.request` shares). Each test gets its own account, so
 * tests never see one another's councils or sessions.
 */
export async function signUp(page: Page, displayName = 'E2E Tester'): Promise<TestAccount> {
  const email = `${uniqueId('user')}@example.com`;
  const res = await page.request.post(`${API}/auth/signup`, {
    data: { displayName, email, password: PASSWORD },
  });
  expect(res.status(), await res.text()).toBe(201);
  return { email, displayName };
}
