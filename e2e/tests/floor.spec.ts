import { expect, test, type Page } from '@playwright/test';

const API = 'http://localhost:8797/api';
const SECURITY_PROMPT = 'Should we add SSO and MFA on admin login before the launch date?';

const entries = (page: Page) => page.getByTestId('transcript').getByTestId('transcript-entry');
const floor = (page: Page) => page.getByTestId('floor-panel');

/** Starts a mock session over the API (fixed seed, deterministic) and opens it. */
async function openSession(page: Page, mode: 'problem' | 'debate' | 'goal', prompt: string) {
  const res = await page.request.post(`${API}/sessions`, {
    data: { councilId: 'strategy-council', mode, prompt, seed: 7 },
  });
  expect(res.ok()).toBe(true);
  const { session } = (await res.json()) as { session: { id: string } };
  await page.goto(`/sessions/${session.id}?view=2d`);
  await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
    timeout: 30_000,
  });
}

test.describe('spotlight discussion (Mode B)', () => {
  test('1-on-1 with a member, @mentions, raised hands, invite and dismiss', async ({ page }) => {
    await openSession(page, 'debate', SECURITY_PROMPT);
    await expect(floor(page)).toHaveAttribute('data-floor', 'open');
    await expect(page.getByTestId('floor-title')).toHaveText('The floor is yours');

    // Spotlight from the member's card.
    await page.getByTestId('hall-2d').locator('[data-agent-id="security"]').press('Enter');
    await page.getByRole('button', { name: 'Discuss 1-on-1' }).click();
    await expect(page.getByTestId('floor-title')).toHaveText('1-on-1 with Security & Risk');
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'spotlight');
    // The spotlighted member's lane stays pinned; the transcript goes back to everyone.
    await expect(page.getByTestId('agent-card')).toContainText('Security & Risk');
    await expect(page.getByRole('tab', { name: 'All council' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByTestId('hall-2d').locator('[data-agent-id="product"]')).toHaveAttribute(
      'data-status',
      'listening',
    );

    // Compose with a keyboard-picked @mention.
    const input = page.getByTestId('floor-input');
    await input.fill(
      'Should we add a review gate and MFA on admin login before the launch date, and what will the license cost per user be? ',
    );
    await input.pressSequentially('@eco');
    await expect(page.getByRole('listbox', { name: 'Mention a member' })).toBeVisible();
    await input.press('Enter');
    await expect(input).toHaveValue(/@economics $/);
    await expect(page.getByTestId('floor-audience')).toContainText(
      'Security & Risk, then Economics & Unit Cost',
    );
    const before = await entries(page).count();
    await input.press('Enter');
    await expect(input).toHaveValue('');

    // The spotlighted member answers first, then the mentioned one; the floor reopens.
    const user = entries(page).and(page.locator('[data-kind="user"]')).last();
    await expect(user).toContainText('review gate and MFA');
    await expect(floor(page)).toHaveAttribute('data-floor', 'open', { timeout: 30_000 });
    const replies = entries(page).and(page.locator('[data-kind="agent"]'));
    await expect(replies.and(page.locator('[data-turn="spotlight_reply"]')).last()).toHaveAttribute(
      'data-agent-id',
      'security',
    );
    await expect(replies.and(page.locator('[data-turn="invited"]')).last()).toHaveAttribute(
      'data-agent-id',
      'economics',
    );
    expect(await entries(page).count()).toBeGreaterThan(before + 2);

    // Listeners whose lane was touched raise a hand; invite one, dismiss the rest.
    const hands = page.getByTestId('raised-hand');
    await expect(hands.first()).toBeVisible();
    const raised = await hands.evaluateAll((els) => els.map((el) => el.dataset.agentId!));
    const [invited, ...others] = raised;
    await hands
      .first()
      .getByRole('button', { name: /^Invite/ })
      .click();
    await expect(
      page.locator(`[data-testid="raised-hand"][data-agent-id="${invited}"]`),
    ).toHaveCount(0);
    await expect(floor(page)).toHaveAttribute('data-floor', 'open', { timeout: 30_000 });
    await expect(replies.last()).toHaveAttribute('data-agent-id', invited!);
    await expect(replies.last()).toHaveAttribute('data-turn', 'invited');

    for (const id of others) {
      await page
        .locator(`[data-testid="raised-hand"][data-agent-id="${id}"]`)
        .getByRole('button', { name: /^Dismiss/ })
        .click();
    }
    await expect(hands).toHaveCount(0);

    // Back to the whole council.
    await page.getByRole('button', { name: 'End 1-on-1' }).click();
    await expect(page.getByTestId('floor-title')).toHaveText('The floor is yours');
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user');
  });

  test('an @all message reaches every member', async ({ page }) => {
    await openSession(page, 'problem', SECURITY_PROMPT);
    const replies = entries(page).and(page.locator('[data-kind="agent"]'));
    const before = await replies.count();
    await page.getByTestId('floor-input').fill('@all anything we missed?');
    await expect(page.getByTestId('floor-audience')).toContainText('the whole council');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(floor(page)).toHaveAttribute('data-floor', 'busy');
    await expect(floor(page)).toHaveAttribute('data-floor', 'open', { timeout: 30_000 });
    await expect(replies).toHaveCount(before + 6);
  });
});

test.describe('goal plan', () => {
  test('lays the stitched plan out in lanes with dependencies', async ({ page }) => {
    await openSession(
      page,
      'goal',
      'Launch a self-serve analytics add-on within one quarter, with SSO, usage-based billing and a public beta in week 8.',
    );
    const plan = page.getByTestId('plan-view');
    await expect(plan).toBeVisible();
    await expect(plan.getByTestId('plan-lane')).toHaveCount(6);
    const steps = plan.getByTestId('plan-step');
    expect(await steps.count()).toBeGreaterThan(5);
    expect(await plan.getByTestId('plan-edge').count()).toBeGreaterThan(0);

    await steps.first().click();
    await expect(plan.getByTestId('plan-step-detail')).toContainText('Acceptance criteria');
  });
});
