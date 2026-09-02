import swc from 'unplugin-swc'
import { defineConfig } from 'vitest/config'

/**
 * `pnpm perf` — the phase-gate performance budgets (gate.md §4).
 *
 * A separate config rather than a tag, because these need a different shape of run:
 * one worker, no parallelism, long timeouts, and a hundred thousand seeded rows they
 * must not share with a concurrent suite. Wall-clock assertions that run alongside
 * other tests measure the other tests.
 */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'nodenext' } })],
  test: {
    env: { VITEST_PERF: '1' },
    environment: 'node',
    globals: true,
    include: ['test/perf/**/*.perf.ts'],
    setupFiles: ['test/perf-setup.ts'],
    testTimeout: 600_000,
    hookTimeout: 900_000,
    fileParallelism: false,
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
  },
})
