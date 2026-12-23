import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@pitwall/contracts': path.resolve(rootDir, 'packages/contracts/src/index.ts'),
      '@pitwall/scenarios/web': path.resolve(rootDir, 'packages/scenarios/src/web.ts'),
      '@pitwall/scenarios/loader': path.resolve(rootDir, 'packages/scenarios/src/loader.ts'),
      '@pitwall/scenarios/fixtures': path.resolve(rootDir, 'packages/scenarios/src/fixtures.ts'),
      '@pitwall/scenarios': path.resolve(rootDir, 'packages/scenarios/src/index.ts'),
      '@pitwall/simulation': path.resolve(rootDir, 'packages/simulation/src/index.ts'),
      '@pitwall/strategy-analysis': path.resolve(rootDir, 'packages/strategy-analysis/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
  },
});
