import { beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { ownerPool, truncateAll } from '../../setup.js'

/**
 * Phase-6 seed gate (P6-T16a; spec §6; gate.md §3) — the sibling of `gates/p3`'s file of
 * the same name, over the phase-6 tables: `pnpm db:seed` twice must add, delete and
 * duplicate nothing.
 *
 * `seedThrough('p6', { walk: false })` isolates the deterministic seed. PD-650/653
 * additionally require the seed to reset all attendance approval state, so this gate
 * checks that no old-model client items/actions or new instances survive a re-seed.
 *
 * Two floors, for two different reasons:
 *
 *   - `DERIVED_TABLES` — `close_policy`: its one row's id is `p6Id('close_policy',
 *     'default')` (a `seedId` hash), so two INDEPENDENT from-scratch seeds
 *     (`truncateAll()` between them) must produce the identical primary key — the same
 *     property `gates/p0`/`p1`/`p3`'s own files assert over their own tables.
 *   - `SERVICE_TABLES` — `approval_chain`, `approval_station`, `external_user_link`,
 *     `delegation`, `notification`, `notification_dedupe`: `ChainService.create`/
 *     `ExternalUserService.invite`/`DelegationService.create` all mint their own
 *     `ulid()` (no id-injection seam — `p6/keys.ts`'s own header), and each ALSO writes
 *     its own `notification`/`notification_dedupe` row as a side effect (`invitation`,
 *     `reverification_lapsed`, `delegation_started` × 2) whose id and `dedupe_key` are
 *     built from THOSE ulids — `notifications.ts`'s fifteen direct, `p6Id`-keyed rows
 *     share both tables with them. A NATURAL-KEY detection query is what keeps a SECOND
 *     seed of the SAME database a no-op (row counts AND ids unchanged, asserted below),
 *     but two INDEPENDENT from-scratch seeds legitimately mint different ulids (and,
 *     downstream, different notification ids/dedupe keys) for the identical set of
 *     rows. Only ROW COUNTS are compared across that case.
 */

const DERIVED_TABLES = ['close_policy'] as const
const SERVICE_TABLES = [
  'approval_chain',
  'approval_station',
  'external_user_link',
  'delegation',
  'notification',
  'notification_dedupe',
] as const
const PHASE_6_TABLES = [...DERIVED_TABLES, ...SERVICE_TABLES] as const

async function rowCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of PHASE_6_TABLES) {
    const { rows } = await ownerPool().query<{ n: string }>(`SELECT count(*)::text AS n FROM "${table}"`)
    counts[table] = Number(rows[0]?.n ?? -1)
  }
  return counts
}

async function primaryKeyColumns(table: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ name: string }>(
    `SELECT a.attname AS name
       FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
      WHERE i.indrelid = to_regclass($1) AND i.indisprimary
      ORDER BY a.attnum`,
    [table],
  )
  if (rows.length === 0) throw new Error(`${table} has no primary key — nothing to fingerprint`)
  return rows.map((row) => row.name)
}

async function keyFingerprint(tables: readonly string[]): Promise<Record<string, string[]>> {
  const fingerprint: Record<string, string[]> = {}
  for (const table of tables) {
    const columns = await primaryKeyColumns(table)
    const projection = columns.map((column) => `"${column}"`).join(', ')
    const { rows } = await ownerPool().query<{ key: string }>(
      `SELECT concat_ws('|', ${projection}) AS key FROM "${table}" ORDER BY 1`,
    )
    fingerprint[table] = rows.map((row) => row.key)
  }
  return fingerprint
}

async function attendanceApprovalState(): Promise<Record<string, number>> {
  const { rows } = await ownerPool().query<{
    attendance_actions: number
    sheet_actions: number
    instances: number
    steps: number
    snapshots: number
    events: number
    client_items: number
    positioned_records: number
    signed_sheets: number
  }>(
    `SELECT
       (SELECT count(*)::int FROM approval_action WHERE subject_kind = 'attendance_record') AS attendance_actions,
       (SELECT count(*)::int FROM approval_action WHERE subject_kind = 'daily_sheet') AS sheet_actions,
       (SELECT count(*)::int FROM approval_instance) AS instances,
       (SELECT count(*)::int FROM approval_instance_step) AS steps,
       (SELECT count(*)::int FROM approval_sheet_snapshot) AS snapshots,
       (SELECT count(*)::int FROM approval_instance_event) AS events,
       (SELECT count(*)::int FROM client_approval) AS client_items,
       (SELECT count(*)::int FROM attendance_record WHERE status <> 'captured' OR current_station_id IS NOT NULL) AS positioned_records,
       (SELECT count(*)::int FROM daily_sheet WHERE status <> 'open' OR supervisor_signed_at IS NOT NULL OR client_signed_at IS NOT NULL) AS signed_sheets`,
  )
  return rows[0] ?? {}
}

function expectAttendanceApprovalReset(state: Record<string, number>): void {
  expect(Object.values(state).every((count) => count === 0), 'seeded attendance approval state must be reset').toBe(true)
}

function expectPopulated(counts: Record<string, number>): void {
  expect(
    Object.entries(counts)
      .filter(([, n]) => n <= 0)
      .map(([table, n]) => `${table} = ${n}`),
    'a phase-6 table the seed never filled: idempotent and useless',
  ).toEqual([])
}

async function runSeed(): Promise<void> {
  await seedThrough('p6', { walk: false })
}

describe('P6 · the phase-6 seed is idempotent', () => {
  let firstCounts: Record<string, number>
  let firstDerivedKeys: Record<string, string[]>
  let firstServiceKeys: Record<string, string[]>

  // `beforeEach`, not `beforeAll` — `test/setup.ts` truncates every business table before
  // EACH case (`p3/seed-idempotent.spec.ts`'s own documented trap).
  beforeEach(async () => {
    await runSeed()
    firstCounts = await rowCounts()
    firstDerivedKeys = await keyFingerprint(DERIVED_TABLES)
    firstServiceKeys = await keyFingerprint(SERVICE_TABLES)
  }, 300_000)

  it('every phase-6 table holds rows — the seed is not vacuously idempotent', () => {
    expectPopulated(firstCounts)
  })

  it('resets records, sheets, instances, snapshots, events, actions, and legacy client items', async () => {
    expectAttendanceApprovalReset(await attendanceApprovalState())
  })

  it('re-seeding an already-seeded database changes no count and no id', async () => {
    expectPopulated(firstCounts)
    await runSeed()
    expect(await rowCounts(), 'a second pnpm db:seed must add, delete and duplicate nothing').toEqual(
      firstCounts,
    )
    expect(
      await keyFingerprint(DERIVED_TABLES),
      'a derived id moved on a same-database re-seed',
    ).toEqual(firstDerivedKeys)
    expect(
      await keyFingerprint(SERVICE_TABLES),
      'a service-minted id moved on a same-database re-seed — the natural-key detection query is not finding the row it already wrote',
    ).toEqual(firstServiceKeys)
  }, 300_000)

  it('seeding an EMPTY database again produces the same DERIVED ids', async () => {
    await truncateAll()
    await runSeed()
    const counts = await rowCounts()
    expectPopulated(counts)
    expect(
      await keyFingerprint(DERIVED_TABLES),
      'a derived id moved between two from-scratch seeds — something calls ulid() for a directly-inserted row',
    ).toEqual(firstDerivedKeys)
    // SERVICE_TABLES: only the COUNT is compared across two independent from-scratch
    // seeds (see this file's header) — the ids themselves are `ulid()`s minted fresh
    // each time by `ChainService.create`/`ExternalUserService.invite`/
    // `DelegationService.create`.
    for (const table of SERVICE_TABLES) {
      expect(counts[table], `${table}'s row count moved between two from-scratch seeds`).toBe(
        firstCounts[table],
      )
    }
  }, 300_000)
})
