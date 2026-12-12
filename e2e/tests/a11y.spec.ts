import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const API = 'http://localhost:8797/api';

/**
 * A 2D hall seat shows a decorative monogram ("PS", aria-hidden) before its caption. axe's
 * label-in-name heuristic still counts the monogram as visible text, but the seat's accessible
 * name begins with exactly the visible caption ("Product & Scope, Product Lead — …"), which is
 * what WCAG 2.5.3 asks for. Only that rule on seats is ignored.
 */
const isSeatMonogram = (rule: string, html: string) =>
  rule === 'label-content-name-mismatch' && html.includes('data-hall-seat');

/** WCAG 2.1 A/AA violations on the page as it stands, reported compactly. */
async function violations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations
    .map((v) => ({ ...v, nodes: v.nodes.filter((n) => !isSeatMonogram(v.id, n.html)) }))
    .filter((v) => v.nodes.length > 0)
    .map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.slice(0, 5).map((n) => n.target.join(' ')),
    }));
}

async function startSession(page: Page, mode: 'debate' | 'goal') {
  const res = await page.request.post(`${API}/sessions`, {
    data: {
      councilId: 'strategy-council',
      mode,
      prompt: 'Should we add SSO and MFA on admin login before the launch date?',
      seed: 7,
    },
  });
  expect(res.ok()).toBe(true);
  const { session } = (await res.json()) as { session: { id: string } };
  return session.id;
}

test.describe('accessibility (axe, WCAG 2.1 AA)', () => {
  test('start, councils and editor pages', async ({ page }) => {
    for (const path of ['/?view=2d', '/councils', '/councils/strategy-council', '/councils/new']) {
      await page.goto(path);
      await expect(page.locator('main')).toBeVisible();
      expect(await violations(page), path).toEqual([]);
    }
  });

  test('a session with the floor open, and its plan', async ({ page }) => {
    const id = await startSession(page, 'goal');
    await page.goto(`/sessions/${id}?view=2d`);
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('floor-panel')).toBeVisible();
    expect(await violations(page)).toEqual([]);

    await page.getByTestId('hall-2d').locator('[data-agent-id="security"]').press('Enter');
    await expect(page.getByTestId('agent-card')).toBeVisible();
    await page.getByTestId('export-menu').locator('summary').click();
    expect(await violations(page)).toEqual([]);
  });

  test('sessions list, replay and archive pages', async ({ page }) => {
    const id = await startSession(page, 'debate');
    await page.goto(`/sessions/${id}?view=2d`);
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
      timeout: 30_000,
    });
    for (const path of ['/sessions', `/sessions/${id}/replay?view=2d`, '/replay']) {
      await page.goto(path);
      await expect(page.locator('main').first()).toBeVisible();
      expect(await violations(page), path).toEqual([]);
    }
  });
});
