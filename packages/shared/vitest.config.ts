import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['@aether/source'] },
  ssr: { resolve: { conditions: ['@aether/source'] } },
  test: { include: ['src/**/*.test.ts'] },
});
