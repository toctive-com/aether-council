import { expect, test, type Page } from '@playwright/test';
import { API, deleteCouncil } from '../support/assistant.js';
import { signUp } from '../support/auth.js';

/**
 * Links users send: read on the server (from the local page server, support/page-server.ts),
 * listed as sources, cited by members and the Head of Council, and kept in replays. Plus the
 * web search setting, which the demo engine cannot honour and says so.
 */

const PAGES = 'http://localhost:8798';
const GUIDE = `${PAGES}/guide`;
const MISSING = `${PAGES}/missing`;
const PROMPT = `Should we add MFA on admin login before launch? Our notes: ${GUIDE} and ${MISSING}`;

const sources = (page: Page) => page.getByTestId('sources-panel').getByTestId('source');

async function waitForFloor(page: Page) {
  await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
    timeout: 30_000,
  });
}

test.describe('Sources', () => {
  test('reads the links a signed-in user sends, and agents and the Head cite them', async ({
    page,
  }) => {
    await signUp(page);
    await page.goto('/?council=strategy-council&view=2d');
    const prompt = page.getByLabel('Prompt for the Strategy Council');
    await prompt.fill(PROMPT);
    await expect(page.getByTestId('link-hint')).toHaveText(
      /The pages behind these 2 links will be read and shared with the council\./,
    );
    await page.getByRole('button', { name: /^Convene/ }).click();
    await expect(page).toHaveURL(/\/sessions\//, { timeout: 15_000 });
    await waitForFloor(page);

    // Both links are listed: one read, one that failed with a reason.
    await expect(sources(page)).toHaveCount(2);
    const guide = sources(page).nth(0);
    await expect(guide.getByRole('link', { name: 'Launch security guide' })).toHaveAttribute(
      'href',
      GUIDE,
    );
    await expect(guide).toContainText('Link in your prompt');
    await guide.getByText('What the agents read').click();
    await expect(guide).toContainText('Enable multi-factor authentication for every admin');
    await expect(guide).not.toContainText('Home · Docs · Pricing');
    await expect(sources(page).nth(1)).toHaveAttribute('data-status', 'failed');
    await expect(sources(page).nth(1)).toContainText(
      'Could not be read: The page was not found (404)',
    );

    // Members cite the page they read.
    const chip = page.getByTestId('transcript').getByTestId('source-chip').first();
    await expect(chip).toHaveAttribute('href', GUIDE);
    await expect(chip).toHaveAttribute('target', '_blank');

    // The Head answers from the pages, citing them.
    const head = page.getByTestId('head-panel');
    await head.getByTestId('head-input').fill('what do the links say?');
    await head.getByTestId('head-input').press('Enter');
    const reply = head.locator('[data-testid="head-message"][data-role="head"]').last();
    await expect(reply.getByTestId('source-chip').first()).toHaveAttribute('href', GUIDE, {
      timeout: 20_000,
    });

    // A link in a floor message is read too, and only once.
    const floor = page.getByTestId('floor-input');
    await floor.fill(`Does this change anything? ${PAGES}/checklist ${GUIDE}`);
    await expect(page.getByTestId('floor-panel').getByTestId('link-hint')).toContainText(
      'these 2 links',
    );
    await floor.press('Enter');
    await expect(sources(page)).toHaveCount(3, { timeout: 20_000 });
    await expect(sources(page).nth(2)).toContainText('Link you sent');
    await expect(sources(page).nth(2)).toContainText('checklist');

    // Replays keep the sources.
    await page.getByRole('link', { name: 'Replay', exact: true }).click();
    await page.getByRole('button', { name: 'Jump to the end' }).click();
    await expect(page.getByTestId('sources-panel').getByTestId('source')).toHaveCount(3, {
      timeout: 20_000,
    });
  });

  test("guests' links are not read", async ({ page }) => {
    await page.goto('/?council=strategy-council&view=2d');
    await page.getByLabel('Prompt for the Strategy Council').fill(PROMPT);
    await expect(page.getByTestId('link-hint')).toHaveText(
      /Links are read only in sessions you start while signed in\./,
    );
    await page.getByRole('button', { name: /^Convene/ }).click();
    await expect(page).toHaveURL(/\/sessions\//, { timeout: 15_000 });
    await waitForFloor(page);
    await expect(page.getByTestId('sources-panel')).toHaveCount(0);
  });

  test('the editor turns web search on; the demo engine runs without it and says so', async ({
    page,
  }) => {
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
      const web = page.getByTestId('web-editor');
      await web.getByLabel('Web search').selectOption('sub_agents');
      await expect(web.getByTestId('web-search-hint')).toContainText(
        'Each sub-agent searches once',
      );
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByTestId('editor-status')).toHaveText('Saved.');

      const res = await page.request.get(`${API}/councils/${encodeURIComponent(id)}`);
      expect(((await res.json()) as { config: { web?: unknown } }).config.web).toEqual({
        search: 'sub_agents',
      });

      const started = await page.request.post(`${API}/sessions`, {
        data: { councilId: id, mode: 'problem', prompt: 'Should we launch in March?', seed: 3 },
      });
      const { session } = (await started.json()) as { session: { id: string } };
      await page.goto(`/sessions/${session.id}?view=2d`);
      await waitForFloor(page);
      await expect(page.getByRole('list', { name: 'Notices' })).toContainText(
        'cannot search the web, so the council works without it',
      );
      await expect(page.getByTestId('web-search-badge')).toHaveCount(0);
    } finally {
      await deleteCouncil(page.request, id);
    }
  });
});
