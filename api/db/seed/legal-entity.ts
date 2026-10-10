import { appPool } from '../../src/platform/db/pool.js'
import { ensureReservedReasonsForExistingEntities } from '../../src/kernel/audit/reserved-reasons.js'

/**
 * `legal_entity` (spec §6 item 1): the one «الشركة» row. Migration 0003 already
 * inserts it — this is `ON CONFLICT (code) DO NOTHING`, exactly like migration
 * 0003's own statement and `api/test/setup.ts`'s `ensureReferenceData()`, because a
 * second row is impossible (`legal_entity_one_default`'s partial unique index) and
 * this seed must never be the thing that tries to violate it.
 */
export async function seedLegalEntity(): Promise<void> {
  await appPool().query(
    `INSERT INTO legal_entity (id, code, name_ar, name_en, is_default)
     VALUES ('00000000000000000000000000', 'TAJWAL', 'تجوال', 'Tajwal', true)
     ON CONFLICT (code) DO NOTHING`,
  )
  await ensureReservedReasonsForExistingEntities(appPool())
}
