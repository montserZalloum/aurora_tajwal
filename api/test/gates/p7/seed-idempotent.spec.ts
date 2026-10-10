import { beforeEach, describe, expect, it } from 'vitest'
import { seedPhase7 } from '../../../db/seed/p7/index.js'
import { seedThrough } from '../../../db/seed/index.js'
import { ownerPool, truncateAll } from '../../setup.js'

/**
 * Phase-7 exit gate, `docs/phases/phase-7-billing/gate.md:37` —
 * `api/test/gates/p7/seed-idempotent.spec.ts`:
 *
 *   > seeds twice → identical counts; every seeded contract passes the billing
 *   > completeness assertions; the AMCO-shaped profile resolves `checkout_threshold` with
 *   > non-empty bands
 *
 * This file owns the FIRST clause; `profiles-complete-billing.spec.ts` owns the other two.
 *
 * Spec §6 / R-14 (`P7-RULINGS.md:210-216`): the phase-7 seed is `seedPhase7`
 * (`api/db/seed/p7/index.ts`), exporting into `SEED_PHASES`. Until P7-T17 lands it THROWS
 * — so every case here is RED today for exactly one reason, the seed, never a missing
 * symbol. The whole estate is loaded first (`seedThrough('p6', { walk: false })`, the same
 * call `gates/p6/seed-idempotent.spec.ts` makes) because phase 7's rows point at phase-1
 * clients/contracts and phase-5 payroll settings; `seedPhase7()` then appends its own.
 *
 * `walk: false`: the walk DRIVES the runtime services whose ids/instants are the runtime's,
 * not the seed's (PD-418, `gates/p6/seed-idempotent.spec.ts`'s own header). This gate is
 * about the DERIVED seed.
 *
 * Two floors, for two reasons:
 *   · DERIVED_TABLES — rows T17 inserts directly carry a `seedId`-derived primary key, so
 *     two INDEPENDENT from-scratch seeds must produce the identical key set.
 *   · OPTIONAL_TABLES — tables the seed MAY fill (usage rows); only counts are compared, so
 *     an empty-but-consistent table cannot make the idempotency claim vacuous for the rest.
 */

/** `seedId`-keyed phase-7 rows — identical ids across two from-scratch seeds. */
const DERIVED_TABLES = ['non_labor_item', 'invoice_template', 'quotation', 'quotation_line'] as const
/** Phase-7 rows whose presence spec §6 does not guarantee; counts only. */
const OPTIONAL_TABLES = ['non_labor_usage'] as const
const PHASE_7_TABLES = [...DERIVED_TABLES, ...OPTIONAL_TABLES] as const

/** The tables spec §6 explicitly seeds — a floor, so the idempotency claim is never vacuous. */
const FLOORED_TABLES = ['non_labor_item', 'invoice_template', 'quotation', 'quotation_line'] as const

async function rowCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of PHASE_7_TABLES) {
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

/** The whole seed through phase 7. `seedPhase7()` is what T17 owes today. */
async function runSeed(): Promise<void> {
  await seedThrough('p6', { walk: false })
  await seedPhase7()
}

describe('P7 · the phase-7 seed is idempotent', () => {
  let firstCounts: Record<string, number>
  let firstDerivedKeys: Record<string, string[]>

  // `beforeEach`, not `beforeAll` — `test/setup.ts` truncates every business table before
  // EACH case (the trap `gates/p3/seed-idempotent.spec.ts` documents).
  beforeEach(async () => {
    await runSeed()
    firstCounts = await rowCounts()
    firstDerivedKeys = await keyFingerprint(DERIVED_TABLES)
  }, 300_000)

  it('every phase-7 table spec §6 names holds rows — the seed is not vacuously idempotent', () => {
    const empty = FLOORED_TABLES.filter((table) => (firstCounts[table] ?? 0) <= 0)
    expect(
      empty.map((table) => `${table} = ${firstCounts[table]}`),
      'a phase-7 table the seed never filled: idempotent and useless (spec §6)',
    ).toEqual([])
  })

  it('re-seeding an already-seeded database changes no count and no id', async () => {
    await runSeed()
    expect(await rowCounts(), 'a second pnpm db:seed must add, delete and duplicate nothing').toEqual(
      firstCounts,
    )
    expect(
      await keyFingerprint(DERIVED_TABLES),
      'a derived phase-7 id moved on a same-database re-seed',
    ).toEqual(firstDerivedKeys)
    const orphanSeries = await ownerPool().query<{ templates: string; items: string }>(`
      SELECT
        (SELECT count(*) FROM invoice_template_series s
          WHERE NOT EXISTS (SELECT 1 FROM invoice_template t WHERE t.series_id = s.id))::text AS templates,
        (SELECT count(*) FROM non_labor_item_series s
          WHERE NOT EXISTS (SELECT 1 FROM non_labor_item nli WHERE nli.series_id = s.id))::text AS items
    `)
    expect(orphanSeries.rows[0], 're-seeding left unused template or non-labor series rows').toEqual({
      templates: '0',
      items: '0',
    })
  }, 300_000)

  it('seeding an EMPTY database again produces the same derived ids', async () => {
    await truncateAll()
    await runSeed()
    const counts = await rowCounts()
    const empty = FLOORED_TABLES.filter((table) => (counts[table] ?? 0) <= 0)
    expect(empty, 'a from-scratch seed filled nothing').toEqual([])
    expect(
      await keyFingerprint(DERIVED_TABLES),
      'a derived id moved between two from-scratch seeds — something calls ulid() for a directly-inserted row',
    ).toEqual(firstDerivedKeys)
    for (const table of OPTIONAL_TABLES) {
      expect(counts[table], `${table}'s row count moved between two from-scratch seeds`).toBe(
        firstCounts[table],
      )
    }
  }, 300_000)
})
