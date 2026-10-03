import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, expect, inject } from 'vitest'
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
 * parallel files do not race), and every table is truncated before each TEST by default — see
 * the `beforeEach` at the foot of this file, not a `beforeAll`. A read-only witness suite may
 * opt into `seedOnceForFile`, which rejects table writes at the database boundary and truncates
 * again when that suite ends. This header said «before each test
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
// 0735: the cycle cache's boot + daily sweep would write pattern_day behind a spec's back.
process.env.ROSTER_CYCLE_SWEEP_DISABLED ??= '1'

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

const SEED_ONCE_GUARD_SCHEMA = 'test_seed_once_read_only_guard'

type SeedOnceRegistration = {
  active: boolean
  guardInstalled: boolean
  sequenceSnapshot: Map<string, string> | null
}

const seedOnceRegistrations = new Set<SeedOnceRegistration>()

function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`
}

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

/**
 * These triggers are server-side, so they reject writes from both ownerPool and the app
 * pool, including a write rolled back or caught by a test. The sequence snapshot below
 * covers nextval/setval, which do not fire table triggers.
 */
async function installSeedOnceWriteGuard(): Promise<void> {
  await removeSeedOnceWriteGuard()
  await ownerPool().query(`CREATE SCHEMA ${quoteIdentifier(SEED_ONCE_GUARD_SCHEMA)}`)
  await ownerPool().query(
    `CREATE FUNCTION ${quoteIdentifier(SEED_ONCE_GUARD_SCHEMA)}.reject_write()
       RETURNS trigger
       LANGUAGE plpgsql
       SET search_path = pg_catalog
     AS $guard$
     BEGIN
       RAISE EXCEPTION 'seed-once witness is read-only: % on %.%',
         TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
         USING ERRCODE = '25006';
     END;
     $guard$`,
  )
  await ownerPool().query(
    `DO $guard$
     DECLARE relation record;
     BEGIN
       FOR relation IN
         SELECT n.nspname AS schema_name, c.relname AS table_name
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
       LOOP
         EXECUTE format(
           'CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON %I.%I '
             'FOR EACH STATEMENT EXECUTE FUNCTION %I.%I()',
           'seed_once_no_write', relation.schema_name, relation.table_name,
           '${SEED_ONCE_GUARD_SCHEMA}', 'reject_write'
         );
         EXECUTE format(
           'CREATE TRIGGER %I BEFORE TRUNCATE ON %I.%I '
             'FOR EACH STATEMENT EXECUTE FUNCTION %I.%I()',
           'seed_once_no_truncate', relation.schema_name, relation.table_name,
           '${SEED_ONCE_GUARD_SCHEMA}', 'reject_write'
         );
       END LOOP;
     END;
     $guard$`,
  )
}

async function removeSeedOnceWriteGuard(): Promise<void> {
  await ownerPool().query(`DROP SCHEMA IF EXISTS ${quoteIdentifier(SEED_ONCE_GUARD_SCHEMA)} CASCADE`)
}

async function sequenceSnapshot(): Promise<Map<string, string>> {
  const { rows: sequences } = await ownerPool().query<{
    schemaname: string
    sequencename: string
  }>(`SELECT schemaname, sequencename FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1, 2`)
  if (sequences.length === 0) return new Map()

  const reads = sequences
    .map(({ schemaname, sequencename }) => {
      const name = `${schemaname}.${sequencename}`
      const relation = `${quoteIdentifier(schemaname)}.${quoteIdentifier(sequencename)}`
      return `SELECT ${quoteLiteral(name)}::text AS sequence_name, last_value::text, is_called::text FROM ${relation}`
    })
    .join(' UNION ALL ')
  const { rows } = await ownerPool().query<{
    sequence_name: string
    last_value: string
    is_called: string
  }>(reads)
  return new Map(rows.map((row) => [row.sequence_name, `${row.last_value}:${row.is_called}`]))
}

function sequenceChanges(before: Map<string, string>, after: Map<string, string>): string[] {
  const names = new Set([...before.keys(), ...after.keys()])
  return [...names].filter((name) => before.get(name) !== after.get(name)).toSorted()
}

function currentTestName(): string {
  return expect.getState().currentTestName ?? '<unknown test>'
}

/**
 * Seed a nested group of read-only witnesses once. The setup hook skips its ordinary
 * per-test truncate only while this group's beforeAll/afterAll window is active. Keeping
 * this API explicit makes a new use a conscious isolation decision.
 */
export function seedOnceForFile(seed: () => Promise<unknown>, timeout = 300_000): void {
  const registration: SeedOnceRegistration = {
    active: false,
    guardInstalled: false,
    sequenceSnapshot: null,
  }
  seedOnceRegistrations.add(registration)

  beforeAll(
    async () => {
      if (IS_PERF_RUN) return
      await truncateAll()
      await seed()
      await installSeedOnceWriteGuard()
      registration.sequenceSnapshot = await sequenceSnapshot()
      registration.guardInstalled = true
      registration.active = true
    },
    timeout,
  )

  afterEach(async () => {
    if (IS_PERF_RUN) return
    if (!registration.active || !registration.guardInstalled || !registration.sequenceSnapshot) {
      throw new Error('seedOnceForFile read-only guard was not active for this test')
    }
    const changed = sequenceChanges(registration.sequenceSnapshot, await sequenceSnapshot())
    if (changed.length > 0) {
      throw new Error(
        `seedOnceForFile detected sequence writes in ${currentTestName()}: ${changed.join(', ')}`,
      )
    }
  })

  afterAll(async () => {
    if (IS_PERF_RUN) return
    try {
      await removeSeedOnceWriteGuard()
    } finally {
      registration.active = false
      registration.guardInstalled = false
      registration.sequenceSnapshot = null
      try {
        await truncateAll()
      } finally {
        seedOnceRegistrations.delete(registration)
      }
    }
  })
}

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
 *
 * `attendance_segment_cutover` joins them for the same reason and a sharper one: it is a
 * migration-owned singleton whose VALUE is the cut-over itself (PD-673 WS-F ruling 1,
 * migration 1156). Truncating it would leave the table empty, and every trigger that reads
 * it treats a missing row exactly like a NULL date — dormant. So a truncated
 * `attendance_segment_cutover` does not fail a test; it silently turns the whole segment
 * model off for that test, and a suite that runs green that way has proved nothing about
 * the product it claims to cover. It is restored (not hardcoded) in `truncateAll()` below,
 * from the row the migration wrote.
 */
const PRESERVED = new Set(['legal_entity', 'rostering_refresh_consumer', 'attendance_segment_cutover'])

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
  // The reserved job actor is migration-owned reference data, but user_account is part of
  // each test's mutable fixture set. Restore this one row after the global truncate so
  // FK-backed audit actions can identify automated work without borrowing a human actor.
  await ownerPool().query(
    `INSERT INTO user_account (id, legal_entity_id, realm, login, display_name, status, is_system)
     VALUES ('system', default_legal_entity_id(), 'staff', 'system', 'النظام', 'active', true)
     ON CONFLICT DO NOTHING`,
  )
  // PD-673 WS-F: the cut-over gate, restored with the value MIGRATION 1156 wrote.
  //
  // The table is in PRESERVED, so the truncate above cannot reach the row — this is the
  // belt to that braces, and it is here because PRESERVED is a name list a future edit can
  // drop. A test (or an older harness) that empties the table outright is the failure mode
  // worth surviving: an absent row reads as «the gate is NULL» inside all three of 1150's
  // triggers, so the segment model would be off and the test would still pass.
  //
  // READ, NOT COPIED. The date lives in exactly one place — the migration — and a second
  // literal here would be a value that can drift from the one the product runs, which is
  // the accident this whole lane exists to prevent. Captured once, in the `beforeAll`
  // below, after migrations have run.
  if (cutoverDate !== undefined) {
    await ownerPool().query(
      `INSERT INTO attendance_segment_cutover (id, segments_required_from) VALUES (true, $1::date)
       ON CONFLICT (id) DO UPDATE SET segments_required_from = EXCLUDED.segments_required_from`,
      [cutoverDate],
    )
  }
}

/**
 * The cut-over date as the migration set it, read once after migrations and then reused by
 * every `truncateAll()`. `null` is a legitimate answer (a database migrated before 1156), and
 * it is stored as `null` rather than left `undefined` precisely so the restore above runs
 * with a NULL date instead of quietly not running: a missing restore and a NULL gate are the
 * same dormancy, and only the former is a harness bug.
 */
let cutoverDate: string | null | undefined

async function readCutoverDate(): Promise<string | null> {
  const { rows } = await ownerPool().query<{ segments_required_from: string | null }>(
    'SELECT segments_required_from::text AS segments_required_from FROM attendance_segment_cutover WHERE id',
  )
  if (rows.length === 0) {
    // No singleton row at all: 1150 inserts it and nothing re-creates it. Restoring a NULL
    // date keeps the table well-formed for the next read, and the guard below turns the
    // anomaly into a loud failure rather than a suite that runs with the gate shut.
    throw new Error(
      'attendance_segment_cutover holds no singleton row: the cut-over gate is unreadable, and every '
        + 'segment trigger treats that as dormant (PD-673 WS-F)',
    )
  }
  return rows[0].segments_required_from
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
  // A worker killed during a witness suite can leave DDL behind in its clone. Remove it
  // before reference-data setup so that the next file starts under the ordinary harness.
  await removeSeedOnceWriteGuard()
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
  // After migrations, because 1156 is what sets the date: read it once here and let every
  // per-test truncation restore it. See `cutoverDate` at the restore.
  cutoverDate = await readCutoverDate()
  await ensureReferenceData()
})

beforeEach(async () => {
  if (IS_PERF_RUN) return
  if ([...seedOnceRegistrations].some((registration) => registration.active)) return
  await truncateAll()
})

afterAll(async () => {
  if (IS_PERF_RUN) return
  await closePool()
  await owner?.end()
})
