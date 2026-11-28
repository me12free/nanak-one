import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)), 'server-only': fileURLToPath(new URL('./scripts/empty-module.mjs', import.meta.url)) },
  },
  test: { include: ['tests/integration/**/*.test.ts'], environment: 'node', testTimeout: 30_000, fileParallelism: false },
});
