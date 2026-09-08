import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const pkg = (name: string) =>
  fileURLToPath(new URL(`../packages/${name}/src`, import.meta.url))

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@tajwal/contracts': pkg('contracts'),
      '@tajwal/seed-data': pkg('seed-data'),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],
    globals: true,
    include: ['test/**/*.{test,spec}.{ts,tsx}'],
    testTimeout: 30000,
  },
})
