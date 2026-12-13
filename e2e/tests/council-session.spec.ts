import { expect, test, type Page } from '@playwright/test';
import { signUp } from '../support/auth.js';
import { uniqueId } from '../support/unique-id.js';

/** Seats in whichever hall is showing (3D renders an accessible button per seat). */
const hall = (page: Page) =>
  page.locator('[data-testid="hall-2d"], [data-testid="hall-3d"]').first();
const seats = (page: Page) => hall(page).locator('[data-agent-id]');
/** Selects by keyboard: the 3D hall's seat buttons are visually hidden behind the canvas. */
const selectSeat = (page: Page, agentId: string) =>
  hall(page).locator(`[data-agent-id="${agentId}"]`).press('Enter');
const entries = (page: Page) => page.getByTestId('transcript').getByTestId('transcript-entry');

async function convene(page: Page, sample: string, options: { paused?: boolean } = {}) {
  await page.goto('/');
  await page.getByRole('button', { name: sample }).click();
  if (options.paused) await page.getByRole('checkbox', { name: 'Start paused' }).check();
  await page.getByRole('button', { name: /^Convene/ }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  // The URL changes before the session page has loaded its data and code; on a busy machine
  // (three workers, software WebGL) that takes longer than the default 5 s.
  await expect(page.getByTestId('session-mode')).toBeVisible({ timeout: 15_000 });
}

test.describe('start page', () => {
  test('previews the chosen council and keeps council and mode in the URL', async ({ page }) => {
    await page.goto('/');
    await expect(seats(page)).toHaveCount(6);

    await page.getByRole('radio', { name: /Design Council/ }).check();
    await expect(page).toHaveURL(/council=design-council/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Design Council');

    await page.getByRole('radio', { name: 'Open Debate' }).click();
    await expect(page).toHaveURL(/mode=debate/);
    await expect(page.getByRole('button', { name: 'Convene · Open Debate' })).toBeVisible();

    await seats(page).first().press('Enter');
    await expect(page.getByTestId('agent-card')).toContainText('UX Research');
  });
});

test.describe('council session', () => {
  test('runs a goal session to the end, streams the transcript and survives a reload', async ({
    page,
  }) => {
    await convene(page, 'Launch goal');
    await expect(page.getByTestId('session-mode')).toHaveText('Goal & Execution Plan');
    await expect(page.getByTestId('provider-badge')).toHaveText('Demo mode');
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
      timeout: 30_000,
    });

    const agentEntries = entries(page).and(page.locator('[data-kind="agent"]'));
    await expect(agentEntries).toHaveCount(6);
    await expect(page.getByRole('tab', { name: /Goal plan/ })).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user');
    await expect(agentEntries).toHaveCount(6); // snapshot + resumed stream, no duplicates
  });

  test('pauses, steps and resumes a session', async ({ page }) => {
    await convene(page, 'Architecture dilemma', { paused: true });
    await expect(page.getByRole('button', { name: 'Resume' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'dispatch');

    await page.getByRole('button', { name: 'Step' }).click();
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'subagents');
    await expect(seats(page).and(page.locator('[data-status="consulting"]'))).toHaveCount(6);

    await page.getByRole('button', { name: '2x' }).click();
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
      timeout: 30_000,
    });
    await expect(page.getByRole('button', { name: '2x' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('selecting an agent in the hall filters the transcript to it and its sub-agents', async ({
    page,
  }) => {
    await convene(page, 'Pricing debate');
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
      timeout: 30_000,
    });

    await selectSeat(page, 'security');
    await expect(page.getByTestId('agent-card')).toContainText('Security & Risk');
    await expect(page.getByRole('tab', { selected: true })).toContainText('Security & Risk');
    await expect(entries(page).and(page.locator('[data-kind="finding"]'))).toHaveCount(3);

    await page.getByRole('tab', { name: 'All council' }).click();
    await expect(entries(page).and(page.locator('[data-kind="finding"]'))).toHaveCount(0);
  });

  test('the round ends with a cited summary whose citations open the transcript', async ({
    page,
  }) => {
    await convene(page, 'Pricing debate');
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
      timeout: 30_000,
    });
    const summary = page.getByRole('region', { name: 'Council summary' });
    await expect(summary).toBeVisible();
    await expect(summary.getByTestId('summary-section')).toHaveCount(6);

    // Start from a filtered, collapsed transcript: the citation has to undo both.
    await selectSeat(page, 'security');
    await page.getByRole('button', { name: 'Collapse council transcript' }).click();

    const citation = summary
      .locator('[data-testid="summary-section"][data-owner="economics"]')
      .getByTestId('summary-citation')
      .first();
    const messageId = await citation.getAttribute('data-message-id');
    expect(messageId).toBeTruthy();
    await citation.click();

    await expect(page.getByTestId('transcript')).toHaveAttribute('data-collapsed', 'false');
    await expect(page.getByRole('tab', { selected: true })).toHaveText('All council');
    const target = entries(page).and(
      page.locator(`[data-kind="agent"][data-message-id="${messageId}"]`),
    );
    await expect(target).toHaveAttribute('data-highlighted', 'true');
    await expect(target).toBeInViewport();

    // On a phone the transcript is a bounded, scrolling panel, not the full log's height.
    await page.setViewportSize({ width: 390, height: 844 });
    const box = await page.getByTestId('transcript').boundingBox();
    expect(box?.height).toBeLessThanOrEqual(844 * 0.7 + 1);
  });

  test('explains a session that does not exist', async ({ page }) => {
    await page.goto('/sessions/00000000-0000-0000-0000-000000000000');
    await expect(page.getByRole('alert')).toContainText('Not found');
    await expect(page.getByRole('alert')).toContainText('There is nothing at this address.');
  });
});

test.describe('councils', () => {
  test('lists councils and shows each member’s lane', async ({ page }) => {
    await page.goto('/councils');
    // Templates are shared and read-only; a guest sees them and no councils of their own.
    const templates = page.getByRole('region', { name: 'Templates' }).getByTestId('council-item');
    await expect(templates).toHaveCount(3);
    await expect(templates.filter({ hasText: 'Template' })).toHaveCount(3);
    await expect(page.getByTestId('guest-councils')).toBeVisible();
    await templates
      .filter({ hasText: 'Programming Council' })
      .getByRole('link', { name: 'View members' })
      .click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Programming Council');
    await expect(page.getByTestId('agent-card')).toHaveCount(6);
    await expect(page.getByRole('table')).toContainText('Software Architect');

    await page.getByRole('link', { name: 'Convene this council' }).click();
    await expect(page).toHaveURL(/council=programming-council/);
  });
});

test.describe('large councils', () => {
  test('seats 12 members in the amphitheater and selects them from the roster', async ({
    page,
  }) => {
    // Making a council needs an account; `page.request` shares the page's session cookie.
    await signUp(page);
    const agents = Array.from({ length: 12 }, (_, i) => ({
      id: `member-${i}`,
      name: `Member ${i}`,
      roleTitle: 'Specialist',
      color: '#5b9dff',
      avatar: { shape: 'orb' },
      scope: {
        summary: `Lane ${i}`,
        in: [{ tag: `m${i}.main`, label: `Lane ${i}`, signals: [`lane${i}`] }],
        out: [],
      },
      watches: [],
      subAgents: [0, 1].map((k) => ({
        id: `m${i}-s${k}`,
        name: `Check ${k}`,
        task: 'Check it.',
        kind: 'check',
        scopeTags: [`m${i}.main`],
      })),
    }));
    const councilId = uniqueId('twelve');
    const created = await page.request.post('http://localhost:8797/api/councils', {
      data: {
        schemaVersion: 1,
        id: councilId,
        name: 'Twelve Council',
        description: 'Twelve members.',
        agents,
      },
    });
    expect(created.status()).toBe(201);

    await page.goto(`/?council=${councilId}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Twelve Council');
    await expect(seats(page)).toHaveCount(12);

    const roster = page.getByTestId('agent-roster');
    await expect(roster.getByRole('button')).toHaveCount(12);
    await roster.getByRole('button', { name: 'Member 7' }).click();
    await expect(page.getByTestId('agent-card')).toContainText('Lane 7');
    await expect(roster.getByRole('button', { name: 'Member 7' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
