import pg from 'pg'
import { dbConfig } from '../../src/platform/db/config.js'

/**
 * The one owner-privileged connection this seed needs.
 *
 * Every other table the seed writes (`role`, `permission`, `role_permission`,
 * `user_account`, `tag`, `reason_code`, `rule_set`, `rule`, `site_profile`,
 * `completeness_report`, `dry_run_report`, `field_visibility`, …) is reachable
 * through `platform/db/pool.ts`'s `appPool()`, the same least-privileged
 * `tajwal_app` connection the running API uses — migration 0002's default
 * privileges grant that role SELECT/INSERT/UPDATE (never DELETE) on every table
 * it did not carve out.
 *
 * `rule_template` is the one carve-out (migration 0006): "templates are seeded,
 * never written at runtime" is enforced by revoking INSERT/UPDATE/DELETE from the
 * app role and leaving it SELECT-only — `template.service.ts`'s
 * `PgTemplateRegistry` is read-only by privilege, not by discipline. Loading the
 * template catalogue therefore has to happen over the connection migrations use:
 * `dbConfig().ownerUrl` (the `tajwal` role in dev, `TEST_DATABASE_URL`'s owner in
 * tests — the same resolution `api/test/setup.ts`'s `ownerPool()` uses).
 */
let pool: pg.Pool | undefined

export function ownerPool(): pg.Pool {
  if (!pool) pool = new pg.Pool({ connectionString: dbConfig().ownerUrl, max: 4 })
  return pool
}

export async function closeOwnerPool(): Promise<void> {
  await pool?.end()
  pool = undefined
}
