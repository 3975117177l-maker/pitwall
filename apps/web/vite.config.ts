import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

export default defineConfig(({ command }) => {
  const includePendingScenarios =
    command === 'serve' || process.env.VITE_ENABLE_PENDING_SCENARIOS === 'true';
  const disabledPendingModule = path.resolve(
    rootDir,
    'packages/scenarios/src/pendingScenarios.disabled.ts',
  );

  return {
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            silverstone: [path.resolve(rootDir, 'content/scenarios/hist-2022-silverstone-01/scenario.json')],
            monaco: [path.resolve(rootDir, 'content/scenarios/hist-2022-monaco-01/scenario.json')],
            hungary: [path.resolve(rootDir, 'content/scenarios/hist-2022-hungary-01/scenario.json')],
          },
        },
      },
    },
    plugins: [
      react(),
      {
        name: 'pitwall-gate-pending-scenarios',
        enforce: 'pre',
        resolveId(source) {
          if (
            !includePendingScenarios &&
            /(?:^|\/)pendingScenarios(?:\.js|\.ts)?$/.test(source)
          ) {
            return disabledPendingModule;
          }
          return null;
        },
      },
    ],
    resolve: {
      alias: {
        '@pitwall/contracts': path.resolve(rootDir, 'packages/contracts/src/index.ts'),
        '@pitwall/scenarios': path.resolve(rootDir, 'packages/scenarios/src/index.ts'),
        '@pitwall/simulation': path.resolve(rootDir, 'packages/simulation/src/index.ts'),
        '@pitwall/strategy-analysis': path.resolve(
          rootDir,
          'packages/strategy-analysis/src/index.ts',
        ),
      },
    },
  };
});
