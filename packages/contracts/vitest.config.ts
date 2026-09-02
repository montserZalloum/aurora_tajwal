import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts'],
    environment: 'node',
    // The suites land in P0-T03 (money.spec.ts).
    passWithNoTests: true,
  },
})
