import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { beforeAll, afterAll, beforeEach, inject } from 'vitest'
import { loadEnv } from '../src/platform/env.js'
import { dbConfig } from '../src/platform/db/config.js'
import { migrate } from '../src/platform/db/migrate.js'
import { closePool } from '../src/platform/db/pool.js'
import { perWorkerDatabaseUrl } from './global-setup.js'

/**
 * The API test harness. Tests run against a real PostgreSQL (`tajwal_test`) —
 * exclusion constraints, partitions, grants and triggers are the invariants, and a
 * fake database cannot prove any of them (PD-5).
 *
 * Files run in PARALLEL, each worker on its own clone of the test database (see
 * test/global-setup.ts — the clone is what makes the per-test truncation below safe).
 * Migrations are applied once per run (guarded by the runner's advisory lock, so
 * parallel files do not race), and every table is truncated before each TEST — see the
 * `beforeEach` at the foot of this file, not a `beforeAll`. This header said «before each test
 * file» for three phases and was wrong (PD-147); the grain decides how a heavy spec is
 * structured, because `beforeAll` runs BEFORE the first `beforeEach` and its data is truncated
 * out from under the first `it()`. A spec importing 1,560 corpus punches once and asserting
 * several things therefore uses ONE `it()`, and says so in its own header.
 * Truncation runs as the owner: the app role has no TRUNCATE grant, which is the
 * point of migration 0002.
 */

const MIGRATIONS = fileURLToPath(new URL('../db/migrations', import.meta.url))

loadEnv()

// A table-backed classification request may outlive the import HTTP response. Keep its
// automatic setImmediate/timer drain disabled in Vitest workers, whose per-file pools close
// at teardown; queue/drainer specs invoke the exported awaitable drain and sweep explicitly.
process.env.CLASSIFICATION_REQUEST_AUTO_DRAIN_DISABLED ??= '1'
// P8-T08: queue drains and interval recovery are exercised explicitly in their specs.
process.env.REPORT_RUN_AUTO_DRAIN_DISABLED ??= '1'
// PD-546: the same for the roster-mismatch detector's post-import runs and hourly sweep; its
// specs call `detectRosterMismatchesForPeriods` / `sweepRosterMismatches` directly.
process.env.ROSTER_MISMATCH_AUTO_DETECT_DISABLED ??= '1'

// Spec files run in parallel, one database per worker: global-setup.ts cloned
// `<base>_w1…wN` before any worker started, and this worker is `VITEST_POOL_ID`. The
// override happens here, before anything calls `dbConfig()` — every pool below and the
// app's own `appPool()` read `TEST_DATABASE_URL` lazily, so all of them land on the clone.
if (inject('perWorkerDatabase') && process.env.VITEST_POOL_ID && process.env.TEST_DATABASE_URL) {
  process.env.TEST_DATABASE_URL = perWorkerDatabaseUrl(
    process.env.TEST_DATABASE_URL,
    Number(process.env.VITEST_POOL_ID),
  )
}

let owner: pg.Pool
let migrated = false

/** Owner-privileged pool: setup, fixtures, truncation, and asserting grants. */
export function ownerPool(): pg.Pool {
  if (!owner) owner = new pg.Pool({ connectionString: dbConfig().ownerUrl, max: 4 })
  return owner
}

/**
 * A pool connected as the least-privileged application role. Invariant tests use it
 * to attempt the violation — `DELETE` on a business table, `UPDATE` on an
 * append-only one — and assert `insufficient_privilege` (INV-10).
 */
export function appRolePool(): pg.Pool {
  const config = dbConfig()
  return new pg.Pool({ connectionString: config.appUrl, max: 2 })
}

/**
 * Tables a test must never truncate.
 *
 * `legal_entity` is created AND populated by migration 0003: it is the reserved
 * «الشركة» dimension every scoped table defaults to and references, so emptying it
 * would cascade the whole schema away and leave later inserts with no default to
 * resolve. It is reference data owned by the migration, not state owned by a test.
 * Everything seeded by `pnpm db:seed` is fair game and gets truncated.
 */
const PRESERVED = new Set(['legal_entity', 'rostering_refresh_consumer'])

/** Every table the migrations created, excluding the runner's own bookkeeping. */
export async function businessTables(): Promise<string[]> {
  const { rows } = await ownerPool().query<{ tablename: string }>(
    `SELECT c.relname AS tablename
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind IN ('r', 'p')
        AND c.relispartition = false
        AND c.relname <> 'schema_migration'
      ORDER BY 1`,
  )
  return rows.map((r) => r.tablename)
}

/**
 * Reference rows a migration created and every test assumes. Asserted rather than
 * assumed: a migration runs once, so a database whose row was destroyed — by an
 * older harness, by a stray TRUNCATE in a test — would stay broken forever with a
 * failure that points at the test, not at the cause. The insert is the same
 * ON CONFLICT DO NOTHING the migration uses, so it is a no-op on a healthy database.
 */
export async function ensureReferenceData(): Promise<void> {
  await ownerPool().query(
    `INSERT INTO rostering_refresh_consumer (name, description) VALUES
       ('rostering_projection',
        'operations/rostering — recomputes rostering_projection for the pair (P2-T09b).'),
       ('attendance_out_of_roster',
        'operations/attendance — refreshes attendance_record.out_of_roster for the pair.')
     ON CONFLICT (name) DO NOTHING`,
  )
  await ownerPool().query(
    `INSERT INTO legal_entity (id, code, name_ar, name_en, is_default)
     VALUES ('00000000000000000000000000', 'TAJWAL', 'تجوال', 'Tajwal', true)
     ON CONFLICT (code) DO NOTHING`,
  )
  // A crashed tenancy-probe run (P3-T29) can leave a second, non-default `legal_entity` row
  // behind — the one table `truncateAll()` never empties (PRESERVED, above). Swept here so
  // the NEXT file's run starts clean regardless of how the previous one ended.
  //
  // DEPENDENT-SAFE, ON PURPOSE. This runs in `beforeAll` — BEFORE this file's own first
  // `beforeEach` truncation (below) — so a crash that killed the PREVIOUS file mid-test can
  // leave `user_account`/`session`/`data_scope`/`user_role` rows (and, for a positive-write
  // probe, `client`/`site`/`department`/`reason_code`/`overtime_authorization` rows) still
  // pointing at the orphaned entity when this sweep runs; every one of those tables carries
  // `legal_entity_id REFERENCES legal_entity(id)` with no `ON DELETE` action, so a bare
  // `DELETE FROM legal_entity` would 23503 on whichever of them survived the crash — the
  // same FK the app.ts:seedSecondLegalEntity's own `cleanup()` (support/app.ts) exists to
  // get right when nothing crashed. DUPLICATED rather than imported: this file cannot import
  // from `support/app.ts`, which already imports `ownerPool` FROM here — that would be a
  // cycle. Keep the two in sync if either changes.
  await ownerPool().query(
    'DELETE FROM audit_event WHERE legal_entity_id IN (SELECT id FROM legal_entity WHERE NOT is_default)',
  )
  await ownerPool().query(
    `DELETE FROM session WHERE user_account_id IN
       (SELECT id FROM user_account WHERE legal_entity_id IN
         (SELECT id FROM legal_entity WHERE NOT is_default))`,
  )
  await ownerPool().query(
    `DELETE FROM user_role WHERE user_account_id IN
       (SELECT id FROM user_account WHERE legal_entity_id IN
         (SELECT id FROM legal_entity WHERE NOT is_default))`,
  )
  await ownerPool().query(
    `DELETE FROM data_scope WHERE user_account_id IN
       (SELECT id FROM user_account WHERE legal_entity_id IN
         (SELECT id FROM legal_entity WHERE NOT is_default))`,
  )
  await ownerPool().query(
    `DELETE FROM user_account WHERE legal_entity_id IN
       (SELECT id FROM legal_entity WHERE NOT is_default)`,
  )
  await ownerPool().query(
    `DELETE FROM overtime_authorization WHERE legal_entity_id IN
       (SELECT id FROM legal_entity WHERE NOT is_default)`,
  )
  // …and any authorisation that names a non-default department while sitting in the default
  // entity (the shape a P3-FIX-06 mutation run leaves behind): the department delete below
  // would otherwise 23503 on it.
  await ownerPool().query(
    `DELETE FROM overtime_authorization WHERE department_id IN
       (SELECT id FROM department WHERE legal_entity_id IN
         (SELECT id FROM legal_entity WHERE NOT is_default))`,
  )
  // P5-T30a: the phase-5 walk plants a PERSON on a SECOND legal entity (the
  // empty-bracket subject). A previous FILE's `seedAll()` leaves it behind while
  // `legal_entity` is PRESERVED, so a later delete of that entity would 23503 on
  // `person_legal_entity_id_fkey`. Nothing else hangs off this person.
  await ownerPool().query(
    `DELETE FROM person WHERE legal_entity_id IN
       (SELECT id FROM legal_entity WHERE NOT is_default)`,
  )
  await ownerPool().query(
    `DELETE FROM department WHERE legal_entity_id IN
       (SELECT id FROM legal_entity WHERE NOT is_default)`,
  )
  await ownerPool().query(
    `DELETE FROM site WHERE legal_entity_id IN
       (SELECT id FROM legal_entity WHERE NOT is_default)`,
  )
  await ownerPool().query(
    `DELETE FROM client WHERE legal_entity_id IN
       (SELECT id FROM legal_entity WHERE NOT is_default)`,
  )
  await ownerPool().query(
    `DELETE FROM reason_code WHERE legal_entity_id IN
       (SELECT id FROM legal_entity WHERE NOT is_default)`,
  )
  await ownerPool().query('DELETE FROM legal_entity WHERE NOT is_default')
}

export async function truncateAll(): Promise<void> {
  const tables = (await businessTables()).filter((t) => !PRESERVED.has(t))
  if (!tables.length) return
  const list = tables.map((t) => `"${t}"`).join(', ')
  await ownerPool().query(`TRUNCATE ${list} RESTART IDENTITY CASCADE`)
}

/**
 * The perf suite imports this file for `ownerPool`, `truncateAll` and
 * `ensureReferenceData`, but supplies its own lifecycle (test/perf-setup.ts): it
 * seeds a hundred thousand rows once and must not have them truncated between
 * cases. Registering these hooks unconditionally would empty its fixture and let the
 * budget pass against no data.
 */
const IS_PERF_RUN = process.env.VITEST_PERF === '1'

beforeAll(async () => {
  if (IS_PERF_RUN) return
  if (!migrated) {
    const config = dbConfig()
    await migrate({
      ownerUrl: config.ownerUrl,
      appRole: config.appRole,
      appPassword: config.appPassword,
      dir: MIGRATIONS,
    })
    migrated = true
  }
  await ensureReferenceData()
})

beforeEach(async () => {
  if (IS_PERF_RUN) return
  await truncateAll()
})

afterAll(async () => {
  if (IS_PERF_RUN) return
  await closePool()
  await owner?.end()
})
