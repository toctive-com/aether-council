import { expect, test } from '@playwright/test';
import {
  API,
  confirm,
  createCouncilByChat,
  deleteCouncil,
  openPanel,
  send,
  sendForProposal,
} from '../support/assistant.js';
import { signUp } from '../support/auth.js';
import { uniqueId } from '../support/unique-id.js';

/**
 * The platform assistant in demo mode: E2E pins LLM_PROVIDER=mock, so the deterministic rule
 * interpreter answers. The assistant needs an account (guests get a sign-in prompt, covered in
 * accounts.spec.ts), so every test signs a fresh account in first. Council names are unique per
 * run, worker and repeat; every test removes the councils it created.
 */

const councilName = (prefix: string) => uniqueId(prefix).replace(/-/g, ' ');

test.describe('assistant side panel', () => {
  test.beforeEach(async ({ page }) => {
    await signUp(page);
  });

  test('opens from the header, toggles with Ctrl+K and closes with Escape', async ({ page }) => {
    await page.goto('/councils');
    const button = page.getByTestId('assistant-button');
    const panel = page.getByTestId('assistant-panel');
    const composer = panel.getByLabel('Message the assistant');
    await expect(button).toHaveAttribute('aria-expanded', 'false');

    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(panel).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Assistant' })).toBeVisible();
    await expect(composer).toBeFocused();
    await expect(panel.getByTestId('assistant-brain')).toHaveAttribute('data-brain', 'rules');

    // Escape closes and hands focus back to the button.
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toBeFocused();

    // Ctrl+K opens; from the page (panel open, focus outside) it focuses the composer;
    // from inside the panel it closes.
    await page.keyboard.press('Control+k');
    await expect(panel).toBeVisible();
    await expect(composer).toBeFocused();
    await page.getByRole('heading', { level: 1 }).click();
    await expect(composer).not.toBeFocused();
    await page.keyboard.press('Control+k');
    await expect(panel).toBeVisible();
    await expect(composer).toBeFocused();
    await page.keyboard.press('Control+k');
    await expect(panel).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test('creates a council by chat, then edits it from its page', async ({ page }) => {
    const name = councilName('Chat Council');
    await page.goto('/');
    const panel = await openPanel(page);

    // Create: the proposal lists the members; nothing exists until it is confirmed.
    const card = await sendForProposal(
      panel,
      `create a council called ${name} with members Contracts, Privacy and Litigation`,
      'create_council',
    );
    for (const member of ['Contracts', 'Privacy', 'Litigation']) {
      await expect(card.getByText(member, { exact: true })).toBeVisible();
    }
    await confirm(card);
    const link = card.getByRole('link', { name: `Open council ${name}` });
    const id = /\/councils\/([^/]+)$/.exec((await link.getAttribute('href')) ?? '')?.[1];
    expect(id).toBeTruthy();

    try {
      await link.click();
      await expect(page).toHaveURL(new RegExp(`/councils/${id}$`));
      // The URL changes before the route's loader resolves; under load that takes a while.
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(name, { timeout: 15_000 });
      await expect(page.getByTestId('agent-card')).toHaveCount(3);
      const description = page.locator('main h1 + p');
      await expect(description).toHaveText(
        `${name}: a council of 3 members — Contracts, Privacy, Litigation.`,
      );

      // Edit from the council's own page: "this council" is the page's council.
      const edit = await sendForProposal(
        panel,
        'add a member Compliance to this council with sub-agents Regulation Scanner and Audit Checker',
        'edit_council',
      );
      const diff = edit.getByTestId('council-diff');
      await expect(diff).toContainText('Added members');
      await expect(diff).toContainText('Compliance');
      await expect(diff).toContainText('Sub-agents: Regulation Scanner, Audit Checker');
      await expect(edit.getByRole('list', { name: 'Notes' })).toContainText(
        'The generated description now matches the new name and members',
      );
      await confirm(edit);

      // The page refreshes after an applied change; the generated description follows.
      await expect(page.getByTestId('agent-card')).toHaveCount(4);
      await expect(description).toHaveText(
        `${name}: a council of 4 members — Contracts, Privacy, Litigation, Compliance.`,
      );
      await page.reload();
      await expect(page.getByTestId('agent-card')).toHaveCount(4);
      await expect(page.getByTestId('agent-card').filter({ hasText: 'Compliance' })).toHaveCount(1);

      await page.goto('/councils');
      await expect(page.getByTestId('council-item').filter({ hasText: name })).toHaveCount(1);
    } finally {
      await deleteCouncil(page.request, id!);
    }
  });

  test('a rejected proposal changes nothing', async ({ page }) => {
    const name = councilName('Reject Council');
    await page.goto('/');
    const panel = await openPanel(page);
    const { id } = await createCouncilByChat(panel, name);
    try {
      const card = await sendForProposal(panel, `remove Legal from ${name}`, 'edit_council');
      await expect(card.getByTestId('council-diff')).toContainText('Removed members');
      await card.getByRole('button', { name: 'Reject' }).click();
      await expect(card.getByTestId('proposal-status')).toHaveText('Rejected');
      await expect(card).toContainText('You rejected this; nothing was changed.');
      await expect(card.getByRole('button', { name: 'Confirm' })).toHaveCount(0);

      const res = await page.request.get(`${API}/councils/${id}`);
      const record = (await res.json()) as { config: { agents: { name: string }[] } };
      expect(record.config.agents.map((a) => a.name)).toEqual(['Legal', 'Security', 'Marketing']);
    } finally {
      await deleteCouncil(page.request, id);
    }
  });

  test("lists models and sets a council's model by command", async ({ page }) => {
    const name = councilName('Model Council');
    await page.goto('/');
    const panel = await openPanel(page);
    const { id } = await createCouncilByChat(panel, name);
    try {
      const list = await send(panel, 'list models matching haiku');
      await expect(list).toContainText('anthropic/claude-haiku-5.5');
      await expect(list).not.toContainText('google/gemini-3.8-flash');

      const unknown = await send(panel, `use model vendor/nonexistent-9 for ${name}`);
      await expect(unknown.getByTestId('proposal-card')).toHaveCount(0);

      const card = await sendForProposal(
        panel,
        `use model anthropic/claude-haiku-5.5 for ${name}`,
        'edit_council',
      );
      await expect(card.getByTestId('council-diff')).toContainText('anthropic/claude-haiku-5.5');
      await confirm(card);

      const res = await page.request.get(`${API}/councils/${id}`);
      const record = (await res.json()) as { config: { models?: { member?: string } } };
      expect(record.config.models?.member).toBe('anthropic/claude-haiku-5.5');
      await page.goto(`/councils/${id}`);
      await expect(page.getByTestId('council-models')).toContainText('anthropic/claude-haiku-5.5');
    } finally {
      await deleteCouncil(page.request, id);
    }
  });

  test('a proposal goes out of date when the council changes first', async ({ page }) => {
    const name = councilName('Stale Council');
    await page.goto('/');
    const panel = await openPanel(page);
    const { id } = await createCouncilByChat(panel, name);
    try {
      const card = await sendForProposal(
        panel,
        `rename ${name} to ${name} Renamed`,
        'edit_council',
      );

      // The council changes elsewhere (here: through the API, e.g. another tab) before the user
      // confirms.
      const current = await page.request.get(`${API}/councils/${id}`);
      const { config } = (await current.json()) as { config: Record<string, unknown> };
      const updated = await page.request.put(`${API}/councils/${id}`, {
        data: { ...config, description: 'Changed elsewhere.' },
      });
      expect(updated.ok()).toBe(true);

      await card.getByRole('button', { name: 'Confirm' }).click();
      await expect(card.getByTestId('proposal-status')).toHaveText('Out of date');
      await expect(card).toContainText('The council changed after this was proposed');

      const after = await page.request.get(`${API}/councils/${id}`);
      expect(((await after.json()) as { name: string }).name).toBe(name);
    } finally {
      await deleteCouncil(page.request, id);
    }
  });

  test('deletes a council after an explicit confirmation', async ({ page }) => {
    const name = councilName('Doomed Council');
    await page.goto('/councils');
    const panel = await openPanel(page);
    const { id } = await createCouncilByChat(panel, name);
    try {
      await expect(page.getByTestId('council-item').filter({ hasText: name })).toHaveCount(1);
      const card = await sendForProposal(panel, `delete council ${name}`, 'delete_council');
      await expect(card).toContainText('This cannot be undone.');
      await confirm(card, 'Delete council');
      await expect(card).toContainText('The council was deleted.');
      await expect(page.getByTestId('council-item').filter({ hasText: name })).toHaveCount(0);
      expect((await page.request.get(`${API}/councils/${id}`)).status()).toBe(404);
    } finally {
      await deleteCouncil(page.request, id);
    }
  });

  test('starts a session from chat and opens it', async ({ page }) => {
    const name = councilName('Session Council');
    await page.goto('/');
    const panel = await openPanel(page);
    const { id } = await createCouncilByChat(panel, name);
    try {
      const card = await sendForProposal(
        panel,
        `start a debate with ${name} about whether we should ship on Friday`,
        'start_session',
      );
      await expect(card).toContainText('Debate');
      await expect(card).toContainText('whether we should ship on Friday');
      await confirm(card);
      await card.getByRole('link', { name: 'Open session' }).click();
      // The session page loads the 3D hall; under full-suite load that takes a while.
      await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/, { timeout: 15_000 });
      await expect(page.getByTestId('session-prompt')).toContainText(
        'whether we should ship on Friday',
        { timeout: 15_000 },
      );
      await expect(page.getByTestId('session-phase')).toHaveAttribute(
        'data-phase',
        'awaiting_user',
        { timeout: 30_000 },
      );
    } finally {
      await deleteCouncil(page.request, id);
    }
  });

  test('refuses to change a built-in council and suggests a copy', async ({ page }) => {
    await page.goto('/');
    const panel = await openPanel(page);
    const reply = await send(panel, 'rename strategy council to Board');
    await expect(reply).toContainText('Strategy Council');
    await expect(reply).toContainText('read-only');
    await expect(reply).toContainText('copy');
    await expect(panel.getByTestId('proposal-card')).toHaveCount(0);
  });

  test('is full width and usable on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/councils');
    const panel = await openPanel(page);
    const box = await panel.boundingBox();
    expect(box?.x).toBe(0);
    expect(box?.width).toBe(390);
    const reply = await send(panel, 'list councils');
    await expect(reply).toContainText('Strategy Council');
    await expect(panel.getByRole('button', { name: 'Close assistant' })).toBeInViewport();
    await expect(panel.getByRole('button', { name: 'Send' })).toBeInViewport();
    const overflow = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBe(0);
    await panel.getByRole('button', { name: 'Close assistant' }).click();
    await expect(panel).toHaveCount(0);
  });
});

test.describe('assistant page', () => {
  test.beforeEach(async ({ page }) => {
    await signUp(page);
  });

  test('continues the panel conversation with a live preview and manages conversations', async ({
    page,
  }) => {
    const name = councilName('Preview Council');
    await page.goto('/councils');
    const panel = await openPanel(page);
    const { id } = await createCouncilByChat(panel, name);
    try {
      // A pending create proposal, then "Open full page": the same conversation continues.
      const draftName = councilName('Draft Council');
      await sendForProposal(
        panel,
        `create a council called ${draftName} with members Pricing, Support`,
        'create_council',
      );
      await panel.getByRole('link', { name: 'Open full page' }).click();
      await expect(page).toHaveURL(/\/assistant$/);
      await expect(page.getByTestId('assistant-panel')).toHaveCount(0);
      const main = page.locator('main');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Assistant', {
        timeout: 15_000,
      });
      // The page heading comes before the conversation list's in reading order.
      await expect(main.getByRole('heading').first()).toHaveText('Assistant');
      await expect(main.getByTestId('proposal-card')).toHaveCount(2);

      // The preview shows the pending new council.
      const preview = main.getByTestId('assistant-preview');
      await expect(preview.getByRole('heading', { name: draftName })).toBeVisible();
      await expect(preview.getByTestId('preview-counts')).toHaveText('2 members · new council');
      await expect(preview.getByTestId('preview-member')).toHaveText([/Pricing/, /Support/]);

      // An edit: member counts and the new member's badge.
      await sendForProposal(main, `add a member Compliance to ${name}`, 'edit_council');
      await expect(preview.getByRole('heading', { name })).toBeVisible();
      await expect(preview.getByTestId('preview-counts')).toHaveText('Members: 3 → 4');
      const added = preview.getByTestId('preview-member').filter({ hasText: 'Compliance' });
      await expect(added.getByText('New', { exact: true })).toBeVisible();
      await expect(
        preview.getByTestId('preview-member').filter({ hasText: 'Legal' }),
      ).not.toContainText('New');

      // The conversation list: ours is active; a new one is empty; selecting ours restores it.
      const list = main.getByTestId('conversation-list');
      const active = list.locator('[data-testid="conversation-item"]:has([aria-current="true"])');
      await expect(active).toHaveCount(1);
      const conversationId = await active.getAttribute('data-conversation-id');
      const ours = list.locator(`[data-conversation-id="${conversationId}"]`);

      await list.getByRole('button', { name: 'New conversation', exact: true }).click();
      await expect(main.getByTestId('assistant-empty')).toBeVisible();
      await expect(main.getByTestId('proposal-card')).toHaveCount(0);
      await expect(preview).toHaveAttribute('data-empty', 'true');
      await expect(list.locator('[aria-current="true"]')).toHaveCount(0);

      await ours.getByRole('button').first().click();
      await expect(main.getByTestId('proposal-card')).toHaveCount(3);
      await expect(ours.locator('[aria-current="true"]')).toHaveCount(1);

      // "Open in panel" goes back to the page the user came from, same conversation.
      await main.getByRole('button', { name: 'Open in panel' }).click();
      await expect(page).toHaveURL(/\/councils$/);
      const reopened = page.getByTestId('assistant-panel');
      await expect(reopened).toBeVisible({ timeout: 15_000 });
      await expect(reopened.getByTestId('proposal-card')).toHaveCount(3);

      // Delete the conversation from the page (it asks first).
      await page.goto('/assistant');
      await expect(ours).toBeVisible();
      await ours.locator(`[data-delete-for="${conversationId}"]`).click();
      await ours.getByRole('group').getByRole('button', { name: 'Delete' }).click();
      await expect(ours).toHaveCount(0);
      await expect(main.getByTestId('assistant-empty')).toBeVisible();
    } finally {
      await deleteCouncil(page.request, id);
    }
  });
});
