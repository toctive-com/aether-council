import { expect, test, type Page } from '@playwright/test';
import { API, deleteCouncil, openPanel } from '../support/assistant.js';
import { PASSWORD, signUp } from '../support/auth.js';
import { uniqueId } from '../support/unique-id.js';

/**
 * Accounts: what guests may do, signing up, out and in through the UI, privacy between
 * accounts, model choices in the editor and the settings page. The server runs with
 * MODELS_FIXTURE, so the model catalogue and key checks never reach OpenRouter.
 */

const templates = (page: Page) =>
  page.getByRole('region', { name: 'Templates' }).getByTestId('council-item');

test.describe('guests', () => {
  test('see the templates, are sent to sign in to build, and get no assistant', async ({
    page,
  }) => {
    await page.goto('/councils');
    await expect(templates(page)).toHaveCount(3);
    await expect(page.getByTestId('guest-councils')).toBeVisible();
    await expect(
      page.getByTestId('guest-councils').getByRole('link', { name: 'Sign in' }),
    ).toBeVisible();
    await expect(page.getByTestId('sign-in-link')).toBeVisible();
    // Templates can be viewed and convened, not cloned or edited.
    await expect(templates(page).getByRole('button', { name: 'Clone' })).toHaveCount(0);
    await expect(templates(page).getByRole('link', { name: 'Edit' })).toHaveCount(0);

    const panel = await openPanel(page);
    await expect(panel.getByTestId('assistant-sign-in')).toBeVisible();
    await expect(
      panel.getByTestId('assistant-sign-in').getByRole('link', { name: 'Sign in' }),
    ).toBeVisible();
    await expect(panel.getByLabel('Message the assistant')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.goto('/assistant');
    await expect(page.locator('main').getByTestId('assistant-sign-in')).toBeVisible();

    await page.goto('/councils/new');
    await expect(page).toHaveURL(/\/login\?redirect=%2Fcouncils%2Fnew$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');

    await page.goto('/settings');
    await expect(page).toHaveURL(/\/login\?redirect=%2Fsettings$/);
  });
});

test.describe('signing up, out and in', () => {
  test('through the UI, coming back to where the guest was sent from', async ({ page }) => {
    const email = `${uniqueId('ui-user')}@example.com`;
    const displayName = 'Ada Lovelace';

    await page.goto('/councils/new');
    await expect(page).toHaveURL(/\/login\?redirect=%2Fcouncils%2Fnew$/);
    await page.getByRole('link', { name: 'Create an account' }).click();
    await expect(page).toHaveURL(/\/signup\?redirect=%2Fcouncils%2Fnew$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Create an account');

    await page.getByLabel('Name', { exact: true }).fill(displayName);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page).toHaveURL(/\/councils\/new$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('New council');
    const account = page.getByTestId('account-button');
    await expect(account).toHaveAccessibleName(displayName);
    await expect(page.getByTestId('sign-in-link')).toHaveCount(0);

    // Sign out from the account menu: back to the councils page as a guest.
    await account.click();
    await expect(account).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/councils$/);
    await expect(page.getByTestId('sign-in-link')).toBeVisible();
    await expect(page.getByTestId('account-button')).toHaveCount(0);
    await expect(page.getByTestId('guest-councils')).toBeVisible();

    // A wrong password is refused without saying which part was wrong.
    await page.getByTestId('sign-in-link').click();
    await expect(page).toHaveURL(/\/login/);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('Wrong email or password');
    await expect(page.getByTestId('account-button')).toHaveCount(0);

    // The right one signs in and returns to the page the guest came from.
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/councils$/, { timeout: 15_000 });
    await expect(page.getByTestId('account-button')).toHaveAccessibleName(displayName);
    await expect(page.getByTestId('guest-councils')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Your councils' })).toBeVisible();
  });
});

test.describe('privacy', () => {
  test("one account's council is invisible to another", async ({ page, browser }) => {
    await signUp(page, 'Owner');
    await page.goto('/councils');
    await templates(page)
      .filter({ hasText: 'Strategy Council' })
      .getByRole('button', { name: 'Clone' })
      .click();
    // A clone opens in the editor straight away.
    await expect(page).toHaveURL(/\/councils\/[^/]+\/edit$/, { timeout: 15_000 });
    const id = decodeURIComponent(/\/councils\/([^/]+)\/edit$/.exec(page.url())![1]!);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Edit /);

    await page.goto('/councils');
    const own = page.getByRole('region', { name: 'Your councils' }).getByTestId('council-item');
    await expect(own).toHaveCount(1);
    await expect(own.getByRole('link', { name: 'Edit' })).toBeVisible();

    const other = await browser.newContext();
    try {
      const stranger = await other.newPage();
      await signUp(stranger, 'Stranger');
      expect((await stranger.request.get(`${API}/councils/${id}`)).status()).toBe(404);
      expect((await stranger.request.delete(`${API}/councils/${id}`)).status()).toBe(404);

      await stranger.goto(`/councils/${id}`);
      await expect(stranger.getByRole('alert')).toContainText('Not found');
      await expect(stranger.getByRole('alert')).toContainText('There is nothing at this address.');

      await stranger.goto('/councils');
      await expect(templates(stranger)).toHaveCount(3);
      await expect(
        stranger.getByRole('region', { name: 'Your councils' }).getByTestId('council-item'),
      ).toHaveCount(0);
    } finally {
      await other.close();
    }

    // Still there for its owner.
    expect((await page.request.get(`${API}/councils/${id}`)).status()).toBe(200);
    await deleteCouncil(page.request, id);
  });
});

test.describe('models', () => {
  test('a council keeps the models picked in the editor', async ({ page }) => {
    await signUp(page);
    const id = uniqueId('e2e-models');
    await page.goto('/councils/new');
    await page.getByLabel('Council name').fill('E2E Models');
    await page.getByLabel('Council id').fill(id);

    // The members' default, by keyboard: type to filter, Enter picks the first match.
    const members = page.getByRole('combobox', { name: "Members' model" });
    await members.click();
    await expect(members).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.getByRole('listbox', { name: "Members' model" }).getByRole('option').first(),
    ).toContainText('Your default model');
    await members.fill('haiku');
    const haiku = page.getByRole('option', { name: /Claude Haiku 5\.5/ });
    await expect(haiku).toBeVisible();
    await expect(
      page.getByRole('listbox', { name: "Members' model" }).getByRole('option'),
    ).toHaveCount(1);
    await members.press('Enter');
    await expect(members).toHaveAttribute('aria-expanded', 'false');
    await expect(members).toHaveValue('Anthropic: Claude Haiku 5.5');

    // One sub-agent's own model, by mouse.
    const member = page.getByTestId('agent-editor').first();
    if ((await member.getAttribute('open')) === null)
      await member.locator('summary').first().click();
    const sub = member.getByTestId('subagent-editor').first();
    const subModel = sub.getByRole('combobox', { name: 'Model' });
    await subModel.click();
    await subModel.fill('gemini');
    await page.getByRole('option', { name: /Gemini 3\.8 Flash/ }).click();
    await expect(subModel).toHaveValue('Google: Gemini 3.8 Flash');

    await expect(page.getByTestId('editor-validity')).toHaveText('Valid council');
    await page.getByRole('button', { name: 'Create council' }).click();
    await expect(page).toHaveURL(new RegExp(`/councils/${id}$`), { timeout: 15_000 });
    const named = page.getByTestId('council-models');
    await expect(named).toContainText('anthropic/claude-haiku-5.5');
    await expect(named).toContainText('google/gemini-3.8-flash');

    const res = await page.request.get(`${API}/councils/${id}`);
    expect(res.status()).toBe(200);
    const { config } = (await res.json()) as {
      config: {
        models?: { member?: string; subAgent?: string };
        agents: { model?: string; subAgents: { model?: string }[] }[];
      };
    };
    expect(config.models?.member).toBe('anthropic/claude-haiku-5.5');
    expect(config.models?.subAgent).toBeUndefined();
    expect(config.agents[0]!.subAgents[0]!.model).toBe('google/gemini-3.8-flash');
    expect(config.agents[0]!.model).toBeUndefined();
    await deleteCouncil(page.request, id);
  });
});

test.describe('settings', () => {
  test('saves and removes an OpenRouter key, and keeps default models', async ({ page }) => {
    const { displayName } = await signUp(page);
    await page.goto('/councils');
    await page.getByTestId('account-button').click();
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
    await expect(page.locator('main')).toContainText(displayName);

    const access = page.getByRole('region', { name: 'Model access' });
    await expect(access.getByTestId('llm-access')).toHaveAttribute('data-mode', 'demo');
    await expect(access.getByTestId('saved-key')).toHaveCount(0);

    const save = access.getByRole('button', { name: 'Save key' });
    await expect(save).toBeDisabled();
    await access.getByLabel('Key', { exact: true }).fill('sk-or-v1-e2etesttesttesttest1234');
    await save.click();
    await expect(access.getByRole('status')).toHaveText('Key checked with OpenRouter and saved.');
    await expect(access.getByTestId('saved-key')).toContainText(/sk-or-…1234/);
    await expect(access.getByTestId('llm-access')).toHaveAttribute('data-mode', 'own-key');
    await expect(access.getByLabel('Replace with a new key')).toHaveValue('');

    await page.reload();
    await expect(access.getByTestId('saved-key')).toContainText(/sk-or-…1234/);
    await expect(access.getByTestId('llm-access')).toHaveAttribute('data-mode', 'own-key');

    await access.getByRole('button', { name: 'Remove key' }).click();
    await expect(access.getByRole('status')).toHaveText('Key removed.');
    await expect(access.getByTestId('saved-key')).toHaveCount(0);
    await expect(access.getByTestId('llm-access')).toHaveAttribute('data-mode', 'demo');
    await expect(access.getByLabel('Key', { exact: true })).toBeVisible();

    // Default models.
    const defaults = page.getByRole('region', { name: 'Default models' });
    const saveModels = defaults.getByRole('button', { name: 'Save default models' });
    await expect(saveModels).toBeDisabled();
    const members = defaults.getByRole('combobox', { name: 'Members' });
    await members.click();
    await members.fill('gpt-5.2');
    await page.getByRole('option', { name: /GPT-5\.2 Mini/ }).click();
    await expect(members).toHaveValue('OpenAI: GPT-5.2 Mini');
    const subAgents = defaults.getByRole('combobox', { name: 'Sub-agents' });
    await subAgents.click();
    await subAgents.fill('haiku');
    await subAgents.press('Enter');
    await expect(subAgents).toHaveValue('Anthropic: Claude Haiku 5.5');
    await saveModels.click();
    await expect(defaults.getByRole('status')).toHaveText('Default models saved.');
    await expect(saveModels).toBeDisabled();

    await page.reload();
    await expect(members).toHaveValue('OpenAI: GPT-5.2 Mini');
    await expect(subAgents).toHaveValue('Anthropic: Claude Haiku 5.5');
  });
});

test.describe('password', () => {
  test('changing it needs the current one and signs out the other devices', async ({
    page,
    browser,
  }) => {
    const { email } = await signUp(page);
    // A second device, signed in with the old password.
    const other = await browser.newContext();
    const login = await other.request.post(`${API}/auth/login`, {
      data: { email, password: PASSWORD },
    });
    expect(login.status()).toBe(200);

    await page.goto('/settings');
    const section = page.getByRole('region', { name: 'Password' });
    const current = section.getByLabel('Current password');
    const next = section.getByLabel('New password');
    const submit = section.getByRole('button', { name: 'Change password' });
    await expect(submit).toBeDisabled();

    await current.fill('not-my-password');
    await next.fill('a-brand-new-password');
    await submit.click();
    await expect(section.getByText('This is not your current password')).toBeVisible();
    await expect(current).toHaveAttribute('aria-invalid', 'true');

    await current.fill(PASSWORD);
    await submit.click();
    await expect(section.getByRole('status')).toHaveText(
      'Password changed. Your other devices are signed out.',
    );
    await expect(current).toHaveValue('');

    // This device stays signed in; the other one is out.
    const mine = await page.request.get(`${API}/auth/me`);
    expect(((await mine.json()) as { user: unknown }).user).not.toBeNull();
    const theirs = await other.request.get(`${API}/auth/me`);
    expect(((await theirs.json()) as { user: unknown }).user).toBeNull();

    // Only the new password signs in now.
    const old = await other.request.post(`${API}/auth/login`, {
      data: { email, password: PASSWORD },
    });
    expect(old.status()).toBe(401);
    const fresh = await other.request.post(`${API}/auth/login`, {
      data: { email, password: 'a-brand-new-password' },
    });
    expect(fresh.status()).toBe(200);
    await other.close();
  });
});
