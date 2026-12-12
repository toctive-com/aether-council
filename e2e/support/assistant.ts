import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

/** The E2E API server (see playwright.config.ts). */
export const API = 'http://localhost:8797/api';

/** Opens the side panel from the header button and returns it. */
export async function openPanel(page: Page): Promise<Locator> {
  const button = page.getByTestId('assistant-button');
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const panel = page.getByTestId('assistant-panel');
  await expect(panel).toBeVisible();
  return panel;
}

/**
 * Sends `text` from the composer inside `root` (the panel or the full page) and waits for the
 * assistant's reply, which the demo-mode brain gives in one turn.
 */
export async function send(root: Locator, text: string): Promise<Locator> {
  const replies = root.locator('[data-testid="assistant-message"][data-role="assistant"]');
  const before = await replies.count();
  const composer = root.getByLabel('Message the assistant');
  await composer.fill(text);
  await composer.press('Enter');
  await expect(replies).toHaveCount(before + 1, { timeout: 15_000 });
  await expect(root.getByTestId('assistant-working')).toHaveCount(0);
  return replies.last();
}

/** The proposal card attached to the latest reply. */
export async function sendForProposal(root: Locator, text: string, kind: string): Promise<Locator> {
  const reply = await send(root, text);
  await expect(reply.getByTestId('proposal-card'), `a proposal for "${text}"`).toBeVisible();
  const proposalId = await reply.getByTestId('proposal-card').getAttribute('data-proposal-id');
  if (!proposalId) throw new Error(`No proposal in the reply to "${text}"`);
  // Pinned by id: later replies must not shift what this locator points at.
  const card = root.locator(`[data-testid="proposal-card"][data-proposal-id="${proposalId}"]`);
  await expect(card).toHaveAttribute('data-kind', kind);
  await expect(card.getByTestId('proposal-status')).toHaveText('Awaiting your OK');
  return card;
}

/** Confirms a pending proposal and waits for it to be applied. */
export async function confirm(card: Locator, label = 'Confirm'): Promise<void> {
  await card.getByRole('button', { name: label }).click();
  await expect(card.getByTestId('proposal-status')).toHaveText('Applied');
}

/** The id of a council from its "Open council <name>" link on an applied proposal card. */
export async function councilIdFrom(card: Locator, name: string): Promise<string> {
  const href = await card.getByRole('link', { name: `Open council ${name}` }).getAttribute('href');
  const id = /\/councils\/([^/?#]+)$/.exec(href ?? '')?.[1];
  if (!id) throw new Error(`No council link on the card (href ${href})`);
  return decodeURIComponent(id);
}

/** Creates a 3-member council by chat and confirms it; returns its id. */
export async function createCouncilByChat(
  root: Locator,
  name: string,
  members = 'Legal, Security and Marketing',
): Promise<{ id: string; card: Locator }> {
  const card = await sendForProposal(
    root,
    `create a council called ${name} with members ${members}`,
    'create_council',
  );
  await confirm(card);
  return { id: await councilIdFrom(card, name), card };
}

/** Removes a council a test created; a council the test already deleted is fine. */
export async function deleteCouncil(request: APIRequestContext, id: string): Promise<void> {
  const res = await request.delete(`${API}/councils/${encodeURIComponent(id)}`);
  expect([204, 404]).toContain(res.status());
}
