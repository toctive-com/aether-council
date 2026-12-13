import { expect, test } from '@playwright/test';
import { signUp } from '../support/auth.js';
import { uniqueId } from '../support/unique-id.js';

test.describe('council editor', () => {
  // Creating and editing councils needs an account (the guest redirect is in accounts.spec.ts).
  test.beforeEach(async ({ page }) => {
    await signUp(page);
  });

  test('creates a council in the form, then runs a session with it', async ({ page }) => {
    const id = uniqueId('e2e-review');
    await page.goto('/councils');
    await page.getByRole('link', { name: 'New council', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('New council');

    await page.getByLabel('Council name').fill('E2E Launch Review');
    await page.getByLabel('Council id').fill(id);
    await page.getByRole('button', { name: '+ Add member' }).click();
    await expect(page.getByTestId('agent-editor')).toHaveCount(3);

    // Adding a member opens only the new one; reopen the first.
    await page.getByTestId('agent-editor').first().locator('summary').click();
    // A broken field blocks saving until it is fixed.
    const firstName = page.getByTestId('agent-editor').first().getByLabel('Name', { exact: true });
    await firstName.fill('');
    await expect(page.getByTestId('editor-validity')).toHaveText('1 issue to fix');
    await expect(page.getByRole('button', { name: 'Create council' })).toBeDisabled();
    await firstName.fill('Launch Lead');
    await expect(page.getByTestId('editor-validity')).toHaveText('Valid council');

    await page.getByRole('button', { name: 'Create council' }).click();
    await expect(page).toHaveURL(new RegExp(`/councils/${id}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('E2E Launch Review');
    await expect(page.getByTestId('agent-card')).toHaveCount(3);

    await page.getByRole('link', { name: 'Convene this council' }).click();
    await expect(page).toHaveURL(new RegExp(`council=${id}`));
    // Earlier runs may have left councils with the same name; pick this run's by id.
    await expect(page.locator(`input[name="council"][value="${id}"]`)).toBeChecked();
    await page.getByRole('button', { name: 'Architecture dilemma' }).click();
    await page.getByRole('button', { name: /^Convene/ }).click();
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/, { timeout: 15_000 });
    await expect(page.getByTestId('session-prompt')).toContainText('E2E Launch Review');
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
      timeout: 30_000,
    });
    await expect(
      page
        .getByTestId('transcript')
        .getByTestId('transcript-entry')
        .and(page.locator('[data-kind="agent"]')),
    ).toHaveCount(3);
  });

  test('copies a template council through the JSON view, edits it and deletes it', async ({
    page,
  }) => {
    const id = uniqueId('e2e-strategy');
    await page.goto('/councils');
    await page
      .getByRole('region', { name: 'Templates' })
      .getByTestId('council-item')
      .filter({ hasText: 'Strategy Council' })
      .filter({ hasText: 'Template' })
      .getByRole('link', { name: 'View members' })
      .click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Strategy Council');
    await page.getByRole('link', { name: 'Copy and edit' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'New council from Strategy Council',
    );

    await page.getByRole('tab', { name: 'JSON' }).click();
    const json = page.getByTestId('json-editor');
    const config = JSON.parse(await json.inputValue()) as { id: string; name: string };
    expect(config.id).toMatch(/^strategy-council-copy/);
    await json.fill('{ "id": ');
    await expect(page.getByTestId('json-error')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Form' })).toBeDisabled();
    await json.fill(JSON.stringify({ ...config, id, name: 'Strategy (E2E)' }, null, 2));
    await expect(page.getByTestId('editor-validity')).toHaveText('Valid council');
    await page.getByRole('button', { name: 'Create council' }).click();
    await expect(page).toHaveURL(new RegExp(`/councils/${id}$`));

    await page.getByRole('link', { name: 'Edit council' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit Strategy (E2E)');
    await expect(page.getByLabel('Council id')).toBeDisabled();
    await page.getByLabel('Description').fill('A trimmed strategy council for E2E.');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByTestId('editor-status')).toHaveText('Saved.');

    await page.getByRole('button', { name: 'Delete council…' }).click();
    await page.getByRole('button', { name: 'Delete for good' }).click();
    await expect(page).toHaveURL(/\/councils$/);
    await expect(
      page.getByTestId('council-item').filter({ hasText: 'Strategy (E2E)' }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('region', { name: 'Templates' }).getByTestId('council-item'),
    ).toHaveCount(3);
  });

  test('opens a copy when asked to edit a template council', async ({ page }) => {
    await page.goto('/councils/design-council/edit');
    await expect(page).toHaveURL(/\/councils\/new\?from=design-council/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'New council from Design Council',
    );
  });
});
