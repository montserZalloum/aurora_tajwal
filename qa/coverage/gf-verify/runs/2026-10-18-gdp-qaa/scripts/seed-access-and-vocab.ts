import { closePool, appPool } from '../../../../../../api/src/platform/db/pool.js'
import { seedFieldVisibility, seedPermissions, seedRolePermissions, seedRoles } from '../../../../../../api/db/seed/access-control.js'
import { ensureQaReasonCodeVocabularies } from '../../../../../../api/db/seed/qa/reason-codes.js'

const expected = process.env.QA_EXPECTED_DB
if (!['tajwal_qa_gdpa_gold05_imp', 'tajwal_qa_gdpa_gold05_imp_after_controls'].includes(expected ?? '')
  || process.env.DATABASE_URL !== `postgres://tajwal:tajwal@localhost:5433/${expected}`) {
  throw new Error('GDP QA seed refused: explicit lane database URL and QA_EXPECTED_DB must match.')
}
const connected = await appPool().query<{ db: string }>('SELECT current_database() AS db')
if (connected.rows[0]?.db !== expected) throw new Error('GDP QA seed refused: connected database differs from the lane clone.')

try {
  await seedRoles()
  await seedPermissions()
  await seedRolePermissions()
  await seedFieldVisibility()
  await ensureQaReasonCodeVocabularies()
  process.stdout.write(`SEEDED access-control and reason vocabularies database=${expected}\n`)
} finally {
  await closePool()
}
