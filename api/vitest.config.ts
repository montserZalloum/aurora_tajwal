import swc from 'unplugin-swc'
import { defineConfig } from 'vitest/config'

/**
 * NestJS providers are decorated classes and Vitest's default esbuild transform
 * drops `emitDecoratorMetadata`; swc keeps it. API tests run against a real
 * PostgreSQL (`tajwal_test`) — no in-memory substitute, because exclusion
 * constraints, partitions and grants are the invariants (PD-5).
 */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'nodenext' } })],
  test: {
    environment: 'node',
    globals: true,
    include: ['test/**/*.spec.ts'],
    // The perf suite is measured wall-clock time over 100k seeded rows. It is run by
    // `pnpm perf` and by the phase gate, never on every commit, where it would be
    // flaky noise rather than signal.
    setupFiles: ['test/setup.ts'],
    exclude: ['test/perf/**'],
    passWithNoTests: true,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
})
