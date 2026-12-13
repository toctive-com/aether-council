import { expect, test, type Page } from '@playwright/test';
import { API, deleteCouncil } from '../support/assistant.js';
import { signUp } from '../support/auth.js';

/**
 * The Head of Council on the demo engine: its private chat, summaries with citations, asking
 * members, running the floor, its place in the hall, replay and export, and its settings in
 * the council editor.
 */

const PROMPT = 'Should we add SSO and MFA on admin login before the launch date?';

const head = (page: Page) => page.getByTestId('head-panel');
const replies = (page: Page) =>
  head(page).locator('[data-testid="head-message"][data-role="head"]');

async function openSession(page: Page, councilId = 'strategy-council') {
  const res = await page.request.post(`${API}/sessions`, {
    data: { councilId, mode: 'debate', prompt: PROMPT, seed: 7 },
  });
  expect(res.ok()).toBe(true);
  const { session } = (await res.json()) as { session: { id: string } };
  await page.goto(`/sessions/${session.id}?view=2d`);
  await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
    timeout: 30_000,
  });
  return session.id;
}

/** Sends a question in the Head panel and waits for its reply. */
async function ask(page: Page, text: string) {
  const before = await replies(page).count();
  const input = head(page).getByTestId('head-input');
  await input.fill(text);
  await input.press('Enter');
  await expect(replies(page)).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(head(page)).toHaveAttribute('data-working', 'false');
  return replies(page).last();
}

test.describe('Head of Council', () => {
  test('summarises with citations that open the transcript', async ({ page }) => {
    await openSession(page);
    await expect(head(page).getByRole('heading', { name: 'Head of Council' })).toBeVisible();
    await expect(page.getByTestId('hall-head')).toHaveAttribute('data-active', 'false');

    await head(page).getByRole('button', { name: 'Summarise so far' }).click();
    const summary = replies(page).last();
    await expect(summary).toHaveAttribute('data-kind', 'summary', { timeout: 20_000 });
    await expect(summary).toContainText('Where each member stands:');
    await expect(page.getByTestId('summary-head')).toContainText('Latest from Head of Council');

    const citation = summary.getByTestId('head-citation').first();
    const messageId = await citation.getAttribute('data-message-id');
    await citation.click();
    await expect(
      page.getByTestId('transcript').locator(`[data-message-id="${messageId}"][data-highlighted]`),
    ).toBeVisible();
  });

  test('asks a member and runs the floor, all visible in the transcript', async ({ page }) => {
    await openSession(page);

    const asked = await ask(page, 'Ask Security about the launch date');
    await expect(asked).toContainText('I asked Security & Risk.');
    await expect(
      page.getByTestId('transcript').locator('[data-kind="head_directive"]').last(),
    ).toContainText('What is your view on the launch date?');
    await expect(
      page.getByTestId('transcript').locator('[data-agent-id="security"]').last(),
    ).toBeVisible();

    await ask(page, '1-on-1 with product');
    await expect(page.getByTestId('floor-title')).toHaveText('1-on-1 with Product & Scope');
    await expect(
      page.getByTestId('transcript').locator('[data-kind="head_action"]').last(),
    ).toContainText('Head of Council: Started a 1-on-1 with Product & Scope');

    await ask(page, 'end the 1-on-1');
    await expect(page.getByTestId('floor-title')).toHaveText('The floor is yours');

    await ask(page, 'pause');
    await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
    await ask(page, 'resume');
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();

    const help = await ask(page, 'help');
    await expect(help).toContainText('ask X about P');
  });

  test('the chat replays and is exported with the session', async ({ page }) => {
    const id = await openSession(page);
    await ask(page, 'ask everyone whether we can launch in Q3');
    await page.request.post(`${API}/sessions/${id}/close`);

    await page.goto(`/sessions/${id}/replay?view=2d`);
    await page.getByTestId('replay-bar').getByRole('button', { name: 'Jump to the end' }).click();
    await expect(head(page).locator('[data-testid="head-message"]')).toHaveCount(2);
    await expect(head(page).getByTestId('head-input')).toHaveCount(0);

    const markdown = await (
      await page.request.get(`${API}/sessions/${id}/export?format=md`)
    ).text();
    expect(markdown).toContain('**Head of Council** → ');
    expect(markdown).toContain('Do you think we can launch in Q3?');
    // The private chat is part of the report too.
    expect(markdown).toContain('## Head of Council');
    expect(markdown).toContain('ask everyone whether we can launch in Q3');
  });

  test('the editor names the Head, and sessions use that name', async ({ page }) => {
    await signUp(page);
    await page.goto('/councils');
    await page
      .getByRole('region', { name: 'Templates' })
      .getByTestId('council-item')
      .filter({ hasText: 'Strategy Council' })
      .getByRole('button', { name: 'Clone' })
      .click();
    await expect(page).toHaveURL(/\/councils\/[^/]+\/edit$/, { timeout: 15_000 });
    const id = decodeURIComponent(/\/councils\/([^/]+)\/edit$/.exec(page.url())![1]!);
    try {
      await page.getByLabel("Head's name").fill('Chief of Staff');
      await page.getByLabel("Head's instructions (optional)").fill('Push for a decision.');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByTestId('editor-status')).toHaveText('Saved.');
      await expect(page.getByText('· unsaved changes')).toHaveCount(0);
      await page.goto(`/councils/${id}`);
      await expect(page.getByTestId('council-head')).toContainText('Chief of Staff');

      await openSession(page, id);
      await expect(head(page).getByRole('heading', { name: 'Chief of Staff' })).toBeVisible();
      const reply = await ask(page, 'who disagrees?');
      await expect(reply).toContainText('Open points of contention:');
    } finally {
      await deleteCouncil(page.request, id);
    }
  });
});
