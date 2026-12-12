import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// esbuild (Vitest's default transform) does not emit decorator metadata, which Nest DI needs.
export default defineConfig({
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2024',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
  resolve: { conditions: ['@aether/source'] },
  ssr: { resolve: { conditions: ['@aether/source'] } },
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Live provider tests spend real tokens; they run only via `pnpm test:live`.
    exclude: ['**/node_modules/**', ...(process.env.LIVE_LLM === '1' ? [] : ['test/live/**'])],
    // Integration tests share one Postgres test database.
    fileParallelism: false,
  },
});
