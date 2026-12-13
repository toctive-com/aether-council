import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  API,
  confirm,
  createCouncilByChat,
  deleteCouncil,
  openPanel,
  sendForProposal,
} from '../support/assistant.js';
import { signUp } from '../support/auth.js';
import { uniqueId } from '../support/unique-id.js';

/**
 * A captioned 2D hall seat shows a decorative monogram ("PS", aria-hidden) before its caption.
 * axe's label-in-name heuristic still counts the monogram as visible text, but the seat's
 * accessible name begins with exactly the visible caption ("Product & Scope, Product Lead — …"),
 * which is what WCAG 2.5.3 asks for. Only that rule, and only on captioned seats, is ignored;
 * uncaptioned seats (large councils, narrow screens) name their monogram and are checked.
 */
const isCaptionedSeatMonogram = (rule: string, html: string) =>
  rule === 'label-content-name-mismatch' &&
  html.includes('data-hall-seat') &&
  html.includes('data-captioned');

/** WCAG 2.1 A/AA violations on the page as it stands, reported compactly. */
async function violations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations
    .map((v) => ({ ...v, nodes: v.nodes.filter((n) => !isCaptionedSeatMonogram(v.id, n.html)) }))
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
    // As a guest: the councils page then shows its sign-in panel.
    for (const path of ['/?view=2d', '/councils', '/councils/strategy-council']) {
      await page.goto(path);
      await expect(page.locator('main')).toBeVisible();
      expect(await violations(page), path).toEqual([]);
    }
    // Signed in: the editor, and the councils page with its Clone buttons.
    await signUp(page);
    for (const path of ['/councils', '/councils/new']) {
      await page.goto(path);
      await expect(page.getByTestId('account-button')).toBeVisible();
      expect(await violations(page), path).toEqual([]);
    }
  });

  test('sign-in, sign-up and settings pages', async ({ page }) => {
    for (const [path, heading] of [
      ['/login', 'Sign in'],
      ['/signup', 'Create an account'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      expect(await violations(page), path).toEqual([]);
    }
    // A failed sign-in shows its alert, which must be accessible too.
    await page.goto('/login');
    await page.getByLabel('Email').fill('nobody@example.com');
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    expect(await violations(page), '/login with an error').toEqual([]);

    await signUp(page);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    expect(await violations(page), '/settings').toEqual([]);
  });

  test('an open model list', async ({ page }) => {
    await signUp(page);
    await page.goto('/settings');
    await page.getByRole('combobox', { name: 'Members' }).click();
    await expect(page.getByRole('listbox', { name: 'Members' })).toBeVisible();
    expect(await violations(page), '/settings with a model list open').toEqual([]);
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
    // Signed in, so the session is listed on /sessions.
    await signUp(page);
    const id = await startSession(page, 'debate');
    await page.goto(`/sessions/${id}?view=2d`);
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
      timeout: 30_000,
    });
    // Scan each page once it has loaded, not its loading state: the replay page first fetches
    // the whole event log, which can take seconds while other workers run sessions.
    const pages = [
      ['/sessions', page.getByRole('heading', { level: 1, name: 'Sessions' })],
      [`/sessions/${id}/replay?view=2d`, page.getByTestId('session-phase')],
      ['/replay', page.getByRole('heading', { level: 1, name: 'Replay an archive' })],
    ] as const;
    for (const [path, ready] of pages) {
      await page.goto(path);
      await expect(ready).toBeVisible({ timeout: 15_000 });
      expect(await violations(page), path).toEqual([]);
    }
  });

  test('a 12-member council, where seats show only monograms, at desktop and phone widths', async ({
    page,
  }) => {
    await signUp(page);
    const councilId = uniqueId('a11y-twelve');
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
    const created = await page.request.post(`${API}/councils`, {
      data: { schemaVersion: 1, id: councilId, name: 'Twelve Council', description: 'x', agents },
    });
    expect(created.status()).toBe(201);

    await page.goto(`/?council=${councilId}&view=2d`);
    await expect(page.locator('[data-hall-seat]')).toHaveCount(12);
    await expect(page.locator('[data-hall-seat][data-captioned]')).toHaveCount(0);
    expect(await violations(page)).toEqual([]);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('[data-hall-seat]')).toHaveCount(12);
    expect(await violations(page)).toEqual([]);
  });

  test('the assistant panel with an applied and a pending proposal', async ({ page }) => {
    await signUp(page);
    const name = uniqueId('A11y Panel').replace(/-/g, ' ');
    await page.goto('/councils');
    const panel = await openPanel(page);
    const { id } = await createCouncilByChat(panel, name);
    try {
      await sendForProposal(
        panel,
        `add a member Compliance to ${name} with sub-agents Rule Finder and Audit Checker`,
        'edit_council',
      );
      await expect(panel.getByTestId('proposal-status')).toHaveText([
        'Applied',
        'Awaiting your OK',
      ]);
      expect(await violations(page)).toEqual([]);

      // The demo-mode command list, open.
      await panel.getByTestId('assistant-brain').locator('summary').click();
      await expect(panel.getByTestId('assistant-brain').getByRole('list')).toBeVisible();
      expect(await violations(page)).toEqual([]);
    } finally {
      await deleteCouncil(page.request, id);
    }
  });

  test('the assistant page with a live preview', async ({ page }) => {
    await signUp(page);
    const name = uniqueId('A11y Page').replace(/-/g, ' ');
    await page.goto('/assistant');
    const main = page.locator('main');
    const { id } = await createCouncilByChat(main, name);
    try {
      const edit = await sendForProposal(main, `remove Marketing from ${name}`, 'edit_council');
      await expect(main.getByTestId('assistant-preview')).toHaveAttribute(
        'data-proposal-id',
        (await edit.getAttribute('data-proposal-id')) ?? '',
      );
      await expect(main.getByTestId('preview-removed')).toHaveText('Marketing');
      expect(await violations(page)).toEqual([]);

      await confirm(edit);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(main.getByTestId('assistant-preview')).toBeVisible();
      expect(await violations(page)).toEqual([]);
    } finally {
      await deleteCouncil(page.request, id);
    }
  });
});
