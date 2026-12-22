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
  const disabledPendingWebModule = path.resolve(
    rootDir,
    'packages/scenarios/src/pendingScenarios.web.disabled.ts',
  );

  return {
    plugins: [
      react(),
      {
        name: 'pitwall-gate-pending-scenarios',
        enforce: 'pre',
        resolveId(source) {
          if (includePendingScenarios) return null;
          if (/(?:^|\/)pendingScenarios\.web(?:\.js|\.ts)?$/.test(source)) {
            return disabledPendingWebModule;
          }
          if (/(?:^|\/)pendingScenarios(?:\.js|\.ts)?$/.test(source)) {
            return disabledPendingModule;
          }
          return null;
        },
      },
    ],
    resolve: {
      alias: {
        '@pitwall/contracts': path.resolve(rootDir, 'packages/contracts/src/index.ts'),
        '@pitwall/scenarios/web': path.resolve(rootDir, 'packages/scenarios/src/web.ts'),
        '@pitwall/scenarios/loader': path.resolve(rootDir, 'packages/scenarios/src/loader.ts'),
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
