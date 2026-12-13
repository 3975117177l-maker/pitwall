import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@pitwall/contracts': path.resolve(rootDir, 'packages/contracts/src/index.ts'),
      '@pitwall/scenarios': path.resolve(rootDir, 'packages/scenarios/src/index.ts'),
      '@pitwall/simulation': path.resolve(rootDir, 'packages/simulation/src/index.ts'),
    },
  },
});
