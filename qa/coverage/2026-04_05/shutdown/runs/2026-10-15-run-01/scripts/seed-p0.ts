import { seedThrough } from '../../../../../../../api/db/seed/index.js'
import { appPool, closePool } from '../../../../../../../api/src/platform/db/pool.js'
import { closeOwnerPool } from '../../../../../../../api/db/seed/owner-pool.js'

const configuredUrl = process.env.DATABASE_URL
const expected = process.env.QA_EXPECTED_DB
if (!configuredUrl) throw new Error('DATABASE_URL is required for the guarded p0 seed.')
if (expected !== 'tajwal_qa_shut0405_202605'
  || process.env.TAJWAL_E2E_EXPECTED_DB !== expected
  || new URL(configuredUrl).pathname.replace(/^\/+/, '') !== expected) {
  throw new Error('p0 seed requires the explicit SHUT0405 April–May 2026 database allowlist and matching DATABASE_URL.')
}
try {
  const connected = (await appPool().query<{ database: string }>('SELECT current_database() AS database')).rows[0]?.database
  if (connected !== expected) throw new Error('p0 seed connection does not match its expected SHUT0405 April–May 2026 database.')
  await seedThrough('p0')
  process.stdout.write('Seeded prefix p0 only.\n')
} finally {
  await closePool()
  await closeOwnerPool()
}
