import { expect, test } from '@playwright/test';

test('hall shell renders and reaches the council server', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.goto('/');
  await expect(page).toHaveTitle('AetherCouncil');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('AetherCouncil');

  const status = page.getByTestId('server-status');
  await expect(status).toHaveAttribute('data-state', 'online');
  await expect(status).toContainText('Council server online');
  expect(consoleErrors).toEqual([]);
});
