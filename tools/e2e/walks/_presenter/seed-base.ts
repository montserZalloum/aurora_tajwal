// Base world for the presentation walk: p0 plus the statutory tables the manual's
// expected payslip depends on (Jordan-2026 tax brackets, 2026 SS wage bound). These are
// back-office reference data, not trainee steps, so the walk never shows them.
import { seedThrough } from '../../../../api/db/seed/index.js'
import { loadSsWageBounds, loadTaxBrackets } from '../../../../api/db/seed/p5/index.js'
import { appPool, closePool } from '../../../../api/src/platform/db/pool.js'
import { closeOwnerPool } from '../../../../api/db/seed/owner-pool.js'

const expected = process.env.QA_EXPECTED_DB
const url = process.env.DATABASE_URL
if (!url || !expected || new URL(url).pathname.replace(/^\/+/, '') !== expected || !/^tajwal_qa_[a-z0-9_]+$/.test(expected)) {
  throw new Error('seed-base requires DATABASE_URL and QA_EXPECTED_DB on an exact tajwal_qa_* database.')
}
try {
  const connected = (await appPool().query<{ database: string }>('SELECT current_database() AS database')).rows[0]?.database
  if (connected !== expected) throw new Error(`seed-base connected to ${connected}, expected ${expected}.`)
  await seedThrough('p0')
  await loadTaxBrackets()
  await loadSsWageBounds()
  // p0 grants no data scopes and scoped() fails closed. Like the owner's tajwal_fresh (the
  // world the manual was written against), staff accounts get the default legal entity.
  await appPool().query(
    `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
     SELECT 'walk-entity-' || ua.login, ua.id, 'legal_entity', default_legal_entity_id(), 'seed', DATE '2020-01-01'
     FROM user_account ua WHERE ua.login = ANY($1::text[])
     ON CONFLICT (id) DO NOTHING`,
    [['U-104', 'U-112', 'U-121', 'U-133', 'U-140', 'U-152', 'U-160']],
  )
  process.stdout.write(`Seeded p0 + tax brackets + SS wage bounds + staff entity scopes into ${expected}.\n`)
} finally {
  await closePool()
  await closeOwnerPool()
}
