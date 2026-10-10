import { appPool } from '../../../src/platform/db/pool.js'
import { ensureReservedReasonsForExistingEntities } from '../../../src/kernel/audit/reserved-reasons.js'

export async function loadMigrationReasonCodes(): Promise<void> {
  const pool = appPool()
  await ensureReservedReasonsForExistingEntities(pool)
}
