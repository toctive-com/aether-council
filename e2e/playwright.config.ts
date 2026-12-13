import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import { TEST_DATABASE_URL } from './global-setup.js';

const WEB_PORT = 3100;
const API_PORT = 8797;
/** Relative to apps/web; inside the git-ignored dist/ but apart from a normal build's output. */
const WEB_OUT_DIR = 'dist/e2e';
const isCI = Boolean(process.env.CI);

// E2E builds and runs production bundles on dedicated ports so it never collides with `pnpm dev`.
// The web bundle bakes VITE_API_URL at build time, so the web server command rebuilds with the E2E API port.
export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  // Software WebGL is CPU-bound; more workers than this starve each other.
  workers: 3,
  // Per-test budget. Under full load a browser context alone has taken 12 s to create and an
  // axe scan 5–7 s (traces from Phase 13), so 30 s flaked. Individual waits keep their own,
  // shorter timeouts, so a real hang still fails at the step that hangs.
  timeout: 60_000,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: isCI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Software WebGL (SwiftShader) so the 3D hall renders in headless CI.
        launchOptions: {
          args: [
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
            '--ignore-gpu-blocklist',
          ],
        },
      },
    },
  ],
  webServer: [
    {
      name: 'pages',
      command: 'node e2e/support/page-server.ts',
      url: 'http://localhost:8798/health',
      reuseExistingServer: false,
      cwd: '..',
    },
    {
      name: 'server',
      command:
        'pnpm --filter @aether/shared build && pnpm --filter @aether/server build && pnpm --filter @aether/server start',
      url: `http://localhost:${API_PORT}/api/health`,
      env: {
        SERVER_PORT: String(API_PORT),
        WEB_ORIGIN: `http://localhost:${WEB_PORT}`,
        // Never write E2E sessions into the dev database.
        DATABASE_URL: TEST_DATABASE_URL,
        // Fast but still paced, so pause/step and streaming remain observable.
        TIMING_SCALE: '0.05',
        LLM_PROVIDER: 'mock',
        // Model pickers and key checks use a saved OpenRouter catalogue, never the network.
        MODELS_FIXTURE: fileURLToPath(
          new URL('../apps/server/test/fixtures/openrouter-models.json', import.meta.url),
        ),
        // A fixed test-only secret, so saving an OpenRouter key works.
        AUTH_SECRET: 'e2e-only-auth-secret-0123456789abcdef0123456789',
        // Sessions read links to the local page server (support/page-server.mjs).
        WEB_FETCH_ALLOW_PRIVATE: 'true',
      },
      reuseExistingServer: false,
      cwd: '..',
    },
    {
      name: 'web',
      // Its own output directory, so E2E never overwrites the bundle a running `vite preview`
      // on port 3000 serves; --bypass-lock lets the two previews coexist (different ports
      // and directories).
      command: `pnpm --filter @aether/web exec vite build --outDir ${WEB_OUT_DIR} && pnpm --filter @aether/web exec vite preview --outDir ${WEB_OUT_DIR} --port ${WEB_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${WEB_PORT}`,
      // VITE_E2E exposes window.__aether (scene state) for the 3D assertions.
      env: { VITE_API_URL: `http://localhost:${API_PORT}`, VITE_E2E: '1' },
      reuseExistingServer: false,
      cwd: '..',
      timeout: 120_000,
    },
  ],
});
