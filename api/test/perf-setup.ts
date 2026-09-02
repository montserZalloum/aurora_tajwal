import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll } from 'vitest'
import { loadEnv } from '../src/platform/env.js'
import { dbConfig } from '../src/platform/db/config.js'
import { migrate } from '../src/platform/db/migrate.js'
import { closePool } from '../src/platform/db/pool.js'
import { ensureReferenceData, ownerPool, truncateAll } from './setup.js'

/**
 * The setup the PERFORMANCE suite uses instead of the ordinary one.
 *
 * The difference is the truncation. `test/setup.ts` empties every table before each
 * test, which is exactly right for a suite where each case must start from a known
 * empty world — and exactly wrong here, where a single `beforeAll` seeds a hundred
 * thousand rows that the measurements then read. Sharing that harness cost the perf
 * suite its whole fixture and reported a retrieval budget met against no data.
 *
 * So: migrate once, clear once, and then leave the database alone.
 */
loadEnv()

const MIGRATIONS = fileURLToPath(new URL('../db/migrations', import.meta.url))

beforeAll(async () => {
  const config = dbConfig()
  await migrate({
    ownerUrl: config.ownerUrl,
    appRole: config.appRole,
    appPassword: config.appPassword,
    dir: MIGRATIONS,
  })
  await truncateAll()
  await ensureReferenceData()
}, 300_000)

afterAll(async () => {
  await closePool()
  await ownerPool().end()
})
