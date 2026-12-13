import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Page } from '@playwright/test';
import { signUp } from '../support/auth.js';

const API = 'http://localhost:8797/api';
const PROMPT = 'Should we add SSO and MFA on admin login before the launch date?';

const entries = (page: Page) => page.getByTestId('transcript').getByTestId('transcript-entry');
const messageIds = (page: Page) =>
  entries(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-message-id')));
const bar = (page: Page) => page.getByTestId('replay-bar');

async function startSession(page: Page): Promise<string> {
  const res = await page.request.post(`${API}/sessions`, {
    data: { councilId: 'strategy-council', mode: 'debate', prompt: PROMPT, seed: 7 },
  });
  expect(res.ok()).toBe(true);
  const { session } = (await res.json()) as { session: { id: string } };
  await page.goto(`/sessions/${session.id}?view=2d`);
  await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
    timeout: 30_000,
  });
  return session.id;
}

async function download(page: Page, testId: string): Promise<Download> {
  const menu = page.getByTestId('export-menu');
  if ((await menu.getAttribute('open')) === null) await menu.locator('summary').click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    menu.getByTestId(testId).click(),
  ]);
  return file;
}

/** Waits for the replay to reach its last event, then returns the transcript's message ids. */
async function replayedIds(page: Page) {
  await expect(bar(page)).toHaveAttribute('data-playing', 'false', { timeout: 60_000 });
  const total = await bar(page).getAttribute('data-total');
  await expect(bar(page)).toHaveAttribute('data-count', total!);
  return messageIds(page);
}

test.describe('exports and replay', () => {
  test('export files are well formed', async ({ page }) => {
    const sessionId = await startSession(page);

    const json = await download(page, 'export-json');
    expect(json.suggestedFilename()).toMatch(/\.json$/);
    const archive = JSON.parse(await readFile(await json.path(), 'utf8')) as {
      format: string;
      version: number;
      session: { id: string; prompt: string };
      events: { seq: number; sessionId: string; type: string }[];
    };
    expect(archive.format).toBe('aether-council-session');
    expect(archive.version).toBe(3);
    expect(archive.session).toMatchObject({ id: sessionId, prompt: PROMPT });
    expect(archive.events[0]!.type).toBe('session:started');
    expect(archive.events.every((e) => e.sessionId === sessionId)).toBe(true);
    const seqs = archive.events.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);

    const md = await readFile(await (await download(page, 'export-md')).path(), 'utf8');
    expect(md).toMatch(/^# /m);
    expect(md).toContain(PROMPT);

    const html = await readFile(await (await download(page, 'export-html')).path(), 'utf8');
    expect(html.trimStart().toLowerCase()).toMatch(/^<!doctype html>/);
    expect(html).toContain(PROMPT);
    // Self-contained: nothing is fetched from elsewhere.
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href="https?:/i);

    // The JSON archive is accepted by the app's own replay loader (full schema check).
    await page.goto('/replay?view=2d');
    await page.getByTestId('archive-input').setInputFiles({
      name: json.suggestedFilename(),
      mimeType: 'application/json',
      buffer: await readFile(await json.path()),
    });
    await expect(page.getByTestId('replay-badge')).toContainText('.json');
    await expect(page.getByTestId('archive-error')).toHaveCount(0);
  });

  test('a replay matches the original session, at any speed', async ({ page }) => {
    const sessionId = await startSession(page);
    const live = await messageIds(page);
    expect(live.length).toBeGreaterThan(3);

    await page.getByRole('link', { name: 'Replay', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${sessionId}/replay`));
    await expect(page.getByTestId('replay-badge')).toBeVisible();
    await expect(bar(page)).toHaveAttribute('data-count', '1');

    // Jump straight to the end.
    await page.getByRole('button', { name: 'Jump to the end' }).click();
    expect(await replayedIds(page)).toEqual(live);
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user');
    await expect(page.getByTestId('summary-panel')).toBeVisible();

    // Play it through from the start at 16x.
    await page.getByRole('button', { name: 'Back to the start' }).click();
    await expect(entries(page)).toHaveCount(0);
    await expect(page.getByTestId('summary-panel')).toHaveCount(0);
    await page.getByRole('button', { name: '16x' }).click();
    await page.getByRole('button', { name: 'Play' }).click();
    await expect(bar(page)).toHaveAttribute('data-playing', 'true');
    expect(await replayedIds(page)).toEqual(live);

    // Beat steps walk backwards from the end.
    const end = Number(await bar(page).getAttribute('data-count'));
    await page.getByRole('button', { name: 'Previous beat' }).click();
    expect(Number(await bar(page).getAttribute('data-count'))).toBeLessThan(end);
  });

  test('the sessions list links to open, replay and download', async ({ page }) => {
    // Only an account's own sessions are listed; a guest's never are.
    await signUp(page);
    const sessionId = await startSession(page);
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Sessions' })
      .click();
    const item = page.locator(`[data-testid="session-item"][data-session-id="${sessionId}"]`);
    await expect(item).toContainText(PROMPT);
    await expect(item.getByTestId('export-json')).toHaveAttribute(
      'href',
      new RegExp(`/sessions/${sessionId}/export\\?format=json$`),
    );
    await item.getByRole('link', { name: 'Replay' }).click();
    await expect(page.getByTestId('replay-badge')).toBeVisible();
  });

  test('a file that is not an archive is rejected with a reason', async ({ page }) => {
    await page.goto('/replay');
    await page.getByTestId('archive-input').setInputFiles({
      name: 'notes.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ format: 'something-else' })),
    });
    await expect(page.getByTestId('archive-error')).toContainText('Invalid session archive');
    await expect(page.getByTestId('replay-bar')).toHaveCount(0);
  });
});
