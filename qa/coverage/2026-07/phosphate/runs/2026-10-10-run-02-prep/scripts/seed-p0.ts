import { seedThrough } from '../../../../api/db/seed/index.js'
import { appPool, closePool } from '../../../../api/src/platform/db/pool.js'
import { closeOwnerPool } from '../../../../api/db/seed/owner-pool.js'

const databaseUrl = process.env.DATABASE_URL
const expected = process.env.QA_EXPECTED_DB
if (!databaseUrl) throw new Error('DATABASE_URL is required for the guarded p0 seed.')
if (!['tajwal_qa_phos_run02', 'tajwal_qa_phos_run02_proof'].includes(expected ?? '')
  || process.env.TAJWAL_E2E_EXPECTED_DB !== expected
  || new URL(databaseUrl).pathname.replace(/^\/+/, '') !== expected) {
  throw new Error('p0 seed requires the explicit matching allowlisted Run-02 target database.')
}
try {
  const connected = (await appPool().query<{ database: string }>('SELECT current_database() AS database')).rows[0]?.database
  if (connected !== expected) throw new Error('p0 seed connection does not match its expected database.')
  await seedThrough('p0')
  process.stdout.write('Seeded prefix p0 only.\n')
} finally {
  await closePool()
  await closeOwnerPool()
}
