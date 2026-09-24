import { SEED_PERIOD } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'

const PERIOD_START = `${SEED_PERIOD.year}-${String(SEED_PERIOD.month).padStart(2, '0')}-01`

/** Attach active seeded employment contracts to the active package covering the walk month. */
export async function attachSeededContractsToWalkPackages(): Promise<void> {
  await appPool().query(
    `WITH eligible AS (
       SELECT ec.id,
              (
                SELECT wp.id
                  FROM work_package wp
                 WHERE wp.client_id = s.client_id
                   AND wp.status = 'active'
                   AND wp.valid_from <= $1::date
                   AND (wp.valid_to IS NULL OR $1::date < wp.valid_to)
                 ORDER BY wp.valid_from DESC, wp.id
                 LIMIT 1
              ) AS work_package_id
         FROM employment_contract ec
         JOIN site s ON s.id = ec.site_id
        WHERE ec.status = 'active' AND ec.work_package_id IS NULL
     )
     UPDATE employment_contract ec
        SET work_package_id = eligible.work_package_id
       FROM eligible
      WHERE ec.id = eligible.id AND eligible.work_package_id IS NOT NULL`,
    [PERIOD_START],
  )
}
