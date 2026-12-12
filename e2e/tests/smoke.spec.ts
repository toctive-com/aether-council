import { expect, test } from '@playwright/test';

test('hall shell renders and reaches the council server', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.goto('/');
  await expect(page).toHaveTitle('AetherCouncil · Council Hall');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Strategy Council');
  await expect(page.getByTestId('server-status')).toHaveAttribute('data-state', 'online');
  expect(consoleErrors).toEqual([]);
});
