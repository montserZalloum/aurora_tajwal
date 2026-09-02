import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Loads the repo-root `.env` into `process.env` for processes that start outside
 * Nest's ConfigModule — the migration CLIs, the seed loader, the test harness and
 * the server's own bootstrap. Values already in the environment win, so CI and the
 * production image keep control.
 *
 * The root is FOUND rather than counted. An earlier version resolved
 * `../../../.env` relative to this module, which is the repo root when the code runs
 * from source and `api/.env` when it runs from `dist` — swc puts the output one
 * level deeper. Every test and every CLI runs from source, so the bug was invisible
 * until the built server was started, and it surfaced as "missing environment
 * variable DATABASE_URL" on the first request rather than at boot. Walking up to the
 * directory that holds `pnpm-workspace.yaml` is correct from either.
 */
let loaded = false

function workspaceRoot(from: string): string | undefined {
  let dir = from
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

export function loadEnv(): void {
  if (loaded) return
  loaded = true
  const root = workspaceRoot(dirname(fileURLToPath(import.meta.url)))
  if (!root) return
  const path = join(root, '.env')
  if (existsSync(path)) process.loadEnvFile(path)
}
