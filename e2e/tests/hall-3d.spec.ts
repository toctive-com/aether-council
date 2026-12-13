import { expect, test, type Page } from '@playwright/test';
import { signUp } from '../support/auth.js';
import { uniqueId } from '../support/unique-id.js';

interface SceneState {
  hall: '2d' | '3d';
  agents: { id: string; status: string; selected: boolean }[];
  camera: { preset: string; position: number[]; target: number[] } | null;
  floor: string | null;
  quality: 'high' | 'medium' | 'low';
  orbs: number;
  frames: number;
}

const scene = (page: Page) =>
  page.evaluate(() => (window as unknown as { __aether?: SceneState }).__aether ?? null);

async function expectDrawing(page: Page) {
  await expect(page.getByTestId('hall-3d')).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(async () => (await scene(page))?.frames ?? 0, { timeout: 20_000 })
    .toBeGreaterThan(5);
}

test.describe('3D council hall', () => {
  test.beforeEach(async ({ page }) => {
    // Clear the saved 2D/3D choice once per test (not on every navigation, so reloads keep it).
    await page.addInitScript(() => {
      if (sessionStorage.getItem('aether:e2e-cleared')) return;
      localStorage.removeItem('aether:hall-view');
      sessionStorage.setItem('aether:e2e-cleared', '1');
    });
  });

  test('renders the chamber in WebGL and mirrors every seat accessibly', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await expectDrawing(page);
    const state = await scene(page);
    expect(state?.hall).toBe('3d');
    expect(state?.agents.map((a) => a.id)).toEqual([
      'architecture',
      'product',
      'execution',
      'economics',
      'security',
      'contrarian',
    ]);
    await expect(
      page.getByRole('list', { name: 'Council members' }).getByRole('button'),
    ).toHaveCount(6);

    // Nameplates are lifted apart so every name stays readable.
    const plates = page.getByTestId('nameplate');
    await expect(plates).toHaveCount(6);
    await expect(plates.first()).toBeVisible();
    await expect
      .poll(async () => {
        const boxes = await plates.evaluateAll((els) =>
          els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect),
        );
        let overlapping = 0;
        for (let i = 0; i < boxes.length; i += 1)
          for (let j = i + 1; j < boxes.length; j += 1) {
            const a = boxes[i]!;
            const b = boxes[j]!;
            if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
              overlapping += 1;
          }
        return overlapping;
      })
      .toBe(0);
    expect(errors).toEqual([]);
  });

  test('camera presets frame the hall, the selected member and the table', async ({ page }) => {
    await page.goto('/');
    await expectDrawing(page);
    await expect.poll(async () => (await scene(page))?.camera?.preset).toBe('overview');

    const camera = page.getByRole('group', { name: 'Camera' });
    await expect(camera.getByRole('button', { name: 'Focus' })).toBeDisabled();
    await page.getByTestId('hall-3d').locator('[data-agent-id="security"]').press('Enter');
    await expect
      .poll(async () => (await scene(page))?.agents.find((a) => a.id === 'security')?.selected)
      .toBe(true);
    await expect(page.getByTestId('agent-card')).toContainText('Security & Risk');

    await camera.getByRole('button', { name: 'Focus' }).click();
    await expect.poll(async () => (await scene(page))?.camera?.preset).toBe('focus');
    await camera.getByRole('button', { name: 'Table' }).click();
    await expect.poll(async () => (await scene(page))?.camera?.target).toEqual([0, 1.6, 0]);
    await camera.getByRole('button', { name: 'Reset view' }).click();
    await expect.poll(async () => (await scene(page))?.camera?.preset).toBe('overview');
  });

  test('mirrors live statuses while a session runs', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Architecture dilemma' }).click();
    await page.getByRole('checkbox', { name: 'Start paused' }).check();
    await page.getByRole('button', { name: /^Convene/ }).click();
    await expectDrawing(page);
    await page.getByRole('button', { name: 'Step' }).click();
    await expect
      .poll(async () => (await scene(page))?.agents.filter((a) => a.status === 'consulting').length)
      .toBe(6);
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
      timeout: 30_000,
    });
    await expect
      .poll(async () => (await scene(page))?.agents.every((a) => a.status === 'idle'))
      .toBe(true);
  });

  test('gives every member its squad of orbs and lights whoever holds the floor', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Pricing debate' }).click();
    await page.getByRole('checkbox', { name: 'Start paused' }).check();
    await page.getByRole('button', { name: /^Convene/ }).click();
    await expectDrawing(page);
    expect((await scene(page))?.orbs).toBe(18);

    // Turns are a fraction of a second at E2E speed: sample every frame in the page instead of polling.
    await page.evaluate(() => {
      const w = window as unknown as {
        __aether?: SceneState;
        __floorSamples?: { speaker: string; floor: string | null }[];
      };
      w.__floorSamples = [];
      const sample = () => {
        const s = w.__aether;
        const speaker = s?.agents.find((a) => a.status === 'speaking')?.id;
        if (speaker) w.__floorSamples!.push({ speaker, floor: s.floor });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByTestId('session-phase')).toHaveAttribute('data-phase', 'awaiting_user', {
      timeout: 30_000,
    });

    const samples = await page.evaluate(
      () =>
        (window as unknown as { __floorSamples: { speaker: string; floor: string | null }[] })
          .__floorSamples,
    );
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.every((s) => s.floor === s.speaker)).toBe(true);
    await expect.poll(async () => (await scene(page))?.floor).toBeNull();
  });

  test('honours a pinned quality tier', async ({ page }) => {
    await page.goto('/?quality=low');
    await expectDrawing(page);
    expect((await scene(page))?.quality).toBe('low');
  });

  test('switches to the 2D hall on request and remembers the choice', async ({ page }) => {
    await page.goto('/');
    await expectDrawing(page);
    await page
      .getByRole('group', { name: 'Hall view' })
      .getByRole('button', { name: '2D' })
      .click();
    await expect(page.getByTestId('hall-2d')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Camera' })).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('hall-2d')).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByTestId('hall-3d')).toHaveCount(0);
    await page
      .getByRole('group', { name: 'Hall view' })
      .getByRole('button', { name: '3D' })
      .click();
    await expectDrawing(page);
  });

  test('switches 3D → 2D → 3D without a reload', async ({ page }) => {
    await page.goto('/');
    await expectDrawing(page);
    const toggle = page.getByRole('group', { name: 'Hall view' });
    for (let round = 0; round < 2; round++) {
      await toggle.getByRole('button', { name: '2D' }).click();
      await expect(page.getByTestId('hall-2d')).toBeVisible();
      // Unmounting the canvas releases its WebGL context; that is not a failure.
      await page.waitForTimeout(800);
      await expect(page.getByText('3D view unavailable on this device')).toHaveCount(0);
      await expect(toggle.getByRole('button', { name: '3D' })).toBeVisible();
      await toggle.getByRole('button', { name: '3D' }).click();
      await expect(page.getByTestId('hall-3d')).toBeVisible({ timeout: 20_000 });
      await expect(toggle.getByRole('button', { name: '3D' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }
    await expectDrawing(page);
  });

  test('?view=2d forces the fallback hall', async ({ page }) => {
    await page.goto('/?view=2d');
    await expect(page.getByTestId('hall-2d')).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByTestId('hall-3d')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Hall view' })).toHaveCount(0);
  });

  test('renders a 64-member council', async ({ page }) => {
    // Making a council needs an account; `page.request` shares the page's session cookie.
    await signUp(page);
    const agents = Array.from({ length: 64 }, (_, i) => ({
      id: `member-${i}`,
      name: `Member ${i}`,
      roleTitle: 'Specialist',
      color: ['#5b9dff', '#2fbf8f', '#f2a33a', '#c792ea', '#ef5f67', '#9aa4b8'][i % 6],
      avatar: {
        shape: ['obelisk', 'orb', 'prism', 'helix', 'crown', 'shard', 'ring', 'lattice'][i % 8],
      },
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
    const councilId = uniqueId('sixty-four');
    const res = await page.request.post('http://localhost:8797/api/councils', {
      data: {
        schemaVersion: 1,
        id: councilId,
        name: 'Sixty-Four Council',
        description: 'Tens of members.',
        agents,
      },
    });
    expect(res.status()).toBe(201);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`/?council=${councilId}`);
    await expectDrawing(page);
    expect((await scene(page))?.agents).toHaveLength(64);
    expect(errors).toEqual([]);
  });
});
