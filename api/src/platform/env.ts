import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * Loads the repo-root `.env` into `process.env` for processes that start outside
 * Nest's ConfigModule — the migration CLIs, the seed loader and the test harness.
 * Values already in the environment win, so CI and the docker image keep control.
 */
let loaded = false

export function loadEnv(): void {
  if (loaded) return
  loaded = true
  const path = fileURLToPath(new URL('../../../.env', import.meta.url))
  if (existsSync(path)) process.loadEnvFile(path)
}
