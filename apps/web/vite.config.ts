import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import viteReact from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const sourceCondition = ['@aether/source'];

export default defineConfig({
  server: { port: 3000 },
  // Resolve @aether/shared to its TypeScript source in both client and SSR builds.
  resolve: { conditions: sourceCondition },
  ssr: { resolve: { conditions: sourceCondition } },
  plugins: [tanstackStart(), viteReact(), tailwindcss()],
});
